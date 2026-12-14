import { Router } from 'express';
import * as ctrl from '../controllers/posController.js';
import { authenticate, authorize } from '../middleware/auth.js';

const router = Router();
router.use(authenticate, authorize('admin'));

router.get('/products', ctrl.listProducts);
router.get('/customers', ctrl.listCustomers);
router.post('/customers', ctrl.registerCustomer);
router.get('/sales', ctrl.listSales);
router.post('/sales', ctrl.createSale);

export default router;
