const router=require('express').Router();
const notifications=require('../models/notificationModel');
const {parseId}=require('../utils/validation');
router.use(require('../middleware/authMiddleware'),require('../middleware/roleMiddleware')('IT','ADMIN'));
router.get('/',async(req,res)=>{
  const limit=req.query.limit===undefined?20:parseId(req.query.limit),before=req.query.before===undefined?null:parseId(req.query.before);
  if(!limit||limit>100||(req.query.before!==undefined&&!before))return res.status(400).json({success:false,message:'Tham số phân trang không hợp lệ.'});
  res.json({success:true,...await notifications.list(req.user,{limit,before})});
});
router.patch('/:id/read',async(req,res)=>{
  const id=parseId(req.params.id);
  if(!id|| (req.body && (typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length)))return res.status(400).json({success:false,message:'Dữ liệu thông báo không hợp lệ.'});
  res.json({success:true,notification:await notifications.read(req.user,id)});
});
module.exports=router;
