class RagError extends Error {
  constructor(code, status, message) { super(message); this.name='RagError'; this.code=code; this.status=status; }
}
function ensureNoSecrets(value) {
  const text=typeof value==='string'?value:JSON.stringify(value);
  const secrets=Object.entries(process.env).filter(([key,v])=> /KEY|SECRET|PASSWORD|TOKEN/.test(key)&&typeof v==='string'&&v.length>=8).map(([,v])=>v);
  if(secrets.some(secret=>text.includes(secret)) || /AIza[A-Za-z0-9_-]{30,}/.test(text) || /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(text)) throw new RagError('SENSITIVE_DATA',400,'Nội dung có thông tin nhạy cảm; không thể xử lý.');
}
module.exports={RagError,ensureNoSecrets};
