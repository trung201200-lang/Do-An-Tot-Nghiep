const router = require('express').Router();
const authenticate = require('../middleware/authMiddleware');
const authorizeRoles = require('../middleware/roleMiddleware');
const tickets = require('../controllers/ticketController');

router.use(authenticate, authorizeRoles('EMPLOYEE', 'IT', 'ADMIN'));
router.post('/', authorizeRoles('EMPLOYEE'), tickets.create);
router.get('/', tickets.list);
router.get('/export.csv', require('../controllers/ticketExportController').exportCsv);
router.get('/assignees', authorizeRoles('ADMIN'), tickets.assignees);
router.get('/:id', tickets.detail);
router.post('/:id/confirm', authorizeRoles('EMPLOYEE'), tickets.confirm);
router.post('/:id/rework', authorizeRoles('EMPLOYEE'), tickets.rework);
router.post('/:id/admin-rework', authorizeRoles('ADMIN'), tickets.adminRework);
router.patch('/:id/assignment', authorizeRoles('ADMIN'), tickets.assign);
router.patch('/:id/accept', authorizeRoles('IT'), tickets.accept);
router.patch('/:id/priority', authorizeRoles('IT', 'ADMIN'), tickets.priority);
router.patch('/:id/status', authorizeRoles('IT', 'ADMIN'), tickets.status);
module.exports = router;
