const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
const config=require('./generationConfig');
const {MAX_TOKENS}=require('./config');
const {normalizeText}=require('./text');
const {readPublished,runPipeline}=require('./pipeline');
const {loadEmbedder}=require('./embedding');
const {retrieve,queryText}=require('./retrieval');
const {selectContext,verifySources}=require('./generationContext');
const {buildOllamaPrompt}=require('./ollamaPrompt');
const {createGenerationProvider,validateProvider}=require('./generationProvider');
const {fallback,normalizeOutput}=require('./generationOutput');
const {RagError,ensureNoSecrets}=require('./generationSafety');
const {observe}=require('./observation');
const {setDiagnosticStage,setDiagnosticProvider,markProviderCalled,logRagError}=require('./ragDiagnostics');
function validateQuestion(question) {
  if(typeof question!=='string'||!question.trim()||Array.from(question).length>config.MAX_QUESTION_CHARACTERS)throw new RagError('INVALID_QUESTION',400,'Câu hỏi phải có từ 1 đến 1000 ký tự.');
  const result=normalizeText(question);ensureNoSecrets(result);return result;
}
async function answerQuestion({question,corpus,embedder,generate,providerName=config.DEFAULT_PROVIDER,providerModel=process.env.OLLAMA_MODEL||config.MODEL,verify=async()=>{},observer}) {
  if(providerName!=='ollama')throw new RagError('GENERATION_PROVIDER_CONFIGURATION',503,'Provider generation không hợp lệ.');
  setDiagnosticProvider(providerName);setDiagnosticStage('question_validation');
  const started=performance.now();question=validateQuestion(question);
  setDiagnosticStage('question_tokenization');
  if(embedder.countTokens(queryText(question))>MAX_TOKENS)throw new RagError('QUESTION_TOO_LONG',400,'Câu hỏi vượt giới hạn token; vui lòng rút gọn.');
  setDiagnosticStage('retrieval');
  const retrieval=await retrieve({question,vectors:corpus.vectors,embedder,k:config.TOP_K,threshold:config.THRESHOLD,observer});
  const timing={queryEmbeddingMs:retrieval.timing.queryEmbeddingMs,retrievalMs:retrieval.timing.searchMs,contextMs:0,generationMs:0,totalMs:0};
  const trace={retrieval:retrieval.topArticles,context:[],provider:providerName,model:providerModel,providerCalled:false,reason:'BELOW_THRESHOLD',timing};
  if(!retrieval.accepted){timing.totalMs=performance.now()-started;return {response:fallback(),trace};}
  setDiagnosticStage('context_selection');
  const contextStart=performance.now();const context=selectContext(retrieval.topArticles,corpus.articles);
  observe(observer,'context',{context,selectionMs:performance.now()-contextStart});
  setDiagnosticStage('source_verify_before');await verify(context);
  observe(observer,'source_verification',{phase:'before',status:'PASS'});
  trace.context=context;timing.contextMs=performance.now()-contextStart;
  if(!context.length){trace.reason='NO_CONTEXT';timing.totalMs=performance.now()-started;return {response:fallback(),trace};}
  setDiagnosticStage('prompt_build');
  const prompt=buildOllamaPrompt(question,context);ensureNoSecrets(prompt);
  observe(observer,'prompt',prompt);
  const generateStart=performance.now();trace.providerCalled=true;
  setDiagnosticStage('provider_generate');markProviderCalled();
  const generated=await generate(prompt);timing.generationMs=performance.now()-generateStart;
  observe(observer,'model_output',generated);
  setDiagnosticStage('output_validation');
  let normalized;const validationStart=performance.now();
  try { normalized=normalizeOutput(generated.text,context);
    observe(observer,'validation',{status:'PASS',reason:normalized.reason,evidence:normalized.evidence,durationMs:performance.now()-validationStart}); }
  catch(error) {
    observe(observer,'validation',{status:'REJECTED',code:error.code,reason:error.validationReason||null,durationMs:performance.now()-validationStart});
    if(error.code==='GENERATION_INVALID_EVIDENCE') {
      const diagnostic=new RagError('OLLAMA_INVALID_EVIDENCE',error.status,'Không xác minh được căn cứ của phản hồi.');
      diagnostic.validationReason=error.validationReason;logRagError(diagnostic);
      Object.assign(trace,{validationCode:diagnostic.code,validationReason:error.validationReason});
      // Discard the entire unverified answer. Continue source verification below.
      normalized={response:{answered:false,
        answer:'Chưa thể xác minh hướng dẫn từ Kho kiến thức cho câu hỏi này. Bạn có thể thử lại hoặc liên hệ bộ phận IT để được hỗ trợ.',
        sources:[]},evidence:[],reason:'INVALID_EVIDENCE'};
    } else {
      if(error.code==='GENERATION_INVALID_OUTPUT') {
        throw new RagError('OLLAMA_INVALID_OUTPUT', error.status,
          'Không xác minh được nội dung hoặc căn cứ của câu trả lời Ollama.');
      }
      throw error;
    }
  }
  setDiagnosticStage('source_verify_after');await verify(context);
  observe(observer,'source_verification',{phase:'after',status:'PASS'});
  setDiagnosticStage('response_prepare');
  Object.assign(trace,{reason:normalized.reason,evidence:normalized.evidence,usage:generated.usage});
  timing.totalMs=performance.now()-started;return {response:normalized.response,trace};
}
// Injection is an internal JS API, not a public request option. loadEmbedding
// permits in-memory service tests without downloading a model or using MySQL.
function createRagService(pool,{provider,loadEmbedding=loadEmbedder,observer}={}) {
  setDiagnosticStage('provider_selection');
  const selectedProvider=validateProvider(provider===undefined?createGenerationProvider():provider);
  setDiagnosticProvider(selectedProvider.name);
  let embedderPromise,corpus,indexKey,busy=false;
  async function prepare(){
    setDiagnosticStage('embedding_load');
    if(!embedderPromise)embedderPromise=loadEmbedding().catch(error=>{embedderPromise=null;throw error;});
    const embedder=await embedderPromise;
    setDiagnosticStage('kb_read');
    const rows=await readPublished(pool);
    setDiagnosticStage('index_snapshot');const key=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    if(key!==indexKey){corpus=rows.length?await runPipeline(pool,embedder):{articles:[],vectors:[]};indexKey=key;}
    observe(observer,'prepared',{indexKey,corpus});
    return {embedder,corpus};
  }
  return {prepare,async ask(question){
    setDiagnosticProvider(selectedProvider.name);setDiagnosticStage('question_validation');
    validateQuestion(question);
    if(busy)throw new RagError('RAG_BUSY',429,'Hệ thống đang xử lý câu hỏi khác; vui lòng thử lại.');
    busy=true;
    try{const start=performance.now();const prepared=await prepare();const preparationMs=performance.now()-start;
      const result=await answerQuestion({question,...prepared,providerName:selectedProvider.name,providerModel:selectedProvider.model,verify:context=>verifySources(pool,context),generate:prompt=>selectedProvider.generate(prompt),observer});
      result.trace.preparationMs=preparationMs;return result;
    }finally{busy=false;}
  },async dispose(){if(embedderPromise)await(await embedderPromise).dispose();}};
}
module.exports={validateQuestion,answerQuestion,createRagService};
