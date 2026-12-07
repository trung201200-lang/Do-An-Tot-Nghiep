const router = require('express').Router();
const { login, me } = require('../controllers/authController');
const authenticate = require('../middleware/authMiddleware');

router.post('/login', require('../middleware/loginRateLimit').createLoginRateLimit(), login);
router.get('/me', authenticate, me);
router.patch('/me', authenticate, require('../controllers/authController').updateMe);

module.exports = router;
