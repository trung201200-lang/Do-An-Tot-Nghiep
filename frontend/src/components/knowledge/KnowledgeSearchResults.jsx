import React,{useEffect,useState} from 'react';
import {apiRequest} from '../../api';
import {readKnowledgeList} from '../../responseData';
import {Alert,Button,EmptyState,LoadingState,Badge} from '../ui';

export default function KnowledgeSearchResults({query,status,token,canManage,onUnauthorized,onOpen,busy}){
  const [offset,setOffset]=useState(0),[retry,setRetry]=useState(0),[state,setState]=useState({loading:true,rows:[],next:null,error:''});
  useEffect(()=>{
    let active=true;const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),15000);
    setState({loading:true,rows:[],next:null,error:''});
    const params=new URLSearchParams({q:query,limit:'20',offset:String(offset),...(canManage&&status?{status}:{})});
    apiRequest(`/knowledge/search?${params}`,{token,signal:controller.signal}).then(data=>{
      const rows=readKnowledgeList(data).filter(a=>canManage||a.status==='PUBLISHED');
      if(data.nextOffset!==null&&(!Number.isSafeInteger(data.nextOffset)||data.nextOffset<=offset))throw new Error('Phân trang tìm kiếm không hợp lệ.');
      if(active)setState({loading:false,rows,next:data.nextOffset,error:''});
    }).catch(error=>{if(!active)return;if(error.status===401)onUnauthorized(error.message);else setState({loading:false,rows:[],next:null,error:error.name==='AbortError'?'Tìm kiếm phản hồi quá lâu. Vui lòng thử lại.':error.message});}).finally(()=>clearTimeout(timer));
    return()=>{active=false;controller.abort();clearTimeout(timer);};
  },[query,status,token,canManage,offset,retry]);
  return <section className="kb-search-results" aria-label="Kết quả tìm nội dung"><p role="status">{state.loading?'Đang tìm mã, tiêu đề và nội dung…':`Trang ${offset/20+1}: ${state.rows.length} kết quả`}</p>{state.loading?<LoadingState/>:state.error?<><Alert>{state.error}</Alert><Button onClick={()=>setRetry(v=>v+1)}>Thử lại tìm kiếm</Button></>:!state.rows.length?<EmptyState icon="book" title="Không tìm thấy bài viết phù hợp" description="Thử từ khóa khác. Tìm kiếm tuân theo quyền truy cập Kho kiến thức."/>:<ul className="kb-list">{state.rows.map(a=><li className="knowledge-card" key={a.id}><div className="knowledge-card__body"><span className="knowledge-code">{a.code}</span> <Badge>{({PUBLISHED:'Đã xuất bản',DRAFT:'Bản nháp',ARCHIVED:'Đã lưu trữ'})[a.status]}</Badge><h3><Button variant="secondary" className="kb-title" data-open-article={a.id} disabled={busy} onClick={()=>onOpen(a.id)}>{a.title}</Button></h3><p className="kb-snippet">{a.snippet}</p></div></li>)}</ul>}{!state.loading&&!state.error&&<div className="actions"><Button variant="secondary" disabled={offset===0} onClick={()=>setOffset(v=>Math.max(0,v-20))}>Trang trước</Button><Button variant="secondary" disabled={state.next===null} onClick={()=>setOffset(state.next)}>Trang sau</Button></div>}</section>;
}
