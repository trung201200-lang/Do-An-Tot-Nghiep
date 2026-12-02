const pool=require('../config/db');
const invalid=()=>Object.assign(new Error('Từ khóa hoặc tham số tìm kiếm không hợp lệ.'),{status:400,isKnowledgeError:true});
function searchQuery(user,query){
  if(Object.keys(query).some(k=>!['q','status','limit','offset'].includes(k))||Object.values(query).some(v=>typeof v!=='string'))throw invalid();
  const q=(query.q||'').trim();
  if(!q||Array.from(q).length>200||(/[\u0000-\u001f]/.test(q)))throw invalid();
  if(query.status&&!['DRAFT','PUBLISHED','ARCHIVED'].includes(query.status))throw invalid();
  if(!['EMPLOYEE','IT','ADMIN'].includes(user.role))throw Object.assign(invalid(),{status:403});
  if(user.role==='EMPLOYEE'&&query.status&&query.status!=='PUBLISHED')throw Object.assign(invalid(),{status:403});
  const limit=query.limit===undefined?20:Number(query.limit),offset=query.offset===undefined?0:Number(query.offset);
  if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>100000)throw invalid();
  const pattern='%'+q.replace(/[!%_]/g,'!$&')+'%';
  const status=user.role==='EMPLOYEE'?'PUBLISHED':query.status;
  const sql=`SELECT id,code,title,content,status,updated_at FROM knowledge_articles
    WHERE (code LIKE ? ESCAPE '!' OR title LIKE ? ESCAPE '!' OR content LIKE ? ESCAPE '!')${status?' AND status=?':''}
    ORDER BY CASE WHEN code=? THEN 0 WHEN title LIKE ? ESCAPE '!' THEN 1 ELSE 2 END,id DESC LIMIT ${limit+1} OFFSET ${offset}`;
  return {sql,params:[pattern,pattern,pattern,...(status?[status]:[]),q,pattern],q,limit,offset};
}
function snippet(content,q){const text=String(content||''),index=text.toLocaleLowerCase('vi').indexOf(q.toLocaleLowerCase('vi'));const start=Math.max(0,index-60);return (start?'…':'')+Array.from(text.slice(start)).slice(0,240).join('')+(Array.from(text.slice(start)).length>240?'…':'');}
async function search(req,res){
  const input=searchQuery(req.user,req.query),[rows]=await pool.execute(input.sql,input.params);
  res.set('Cache-Control','no-store');
  res.json({success:true,articles:rows.slice(0,input.limit).map(({content,...row})=>({...row,snippet:snippet(content,input.q)})),nextOffset:rows.length>input.limit?input.offset+input.limit:null});
}
module.exports={search,searchQuery,snippet};
