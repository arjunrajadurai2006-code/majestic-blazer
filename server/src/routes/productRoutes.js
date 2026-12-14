import { Router } from 'express';
import * as ctrl from '../controllers/productController.js';
import { authenticate, optionalAuthenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { productListRules, productRules, validateProductId } from '../validators/catalogValidators.js';

const router = Router();
router.get('/', optionalAuthenticate, validate(productListRules), ctrl.list);
router.get('/id/:id', optionalAuthenticate, validateProductId, ctrl.getById);
router.get('/:slug', ctrl.getBySlug);
router.post('/', authenticate, authorize('admin'), validate(productRules), ctrl.create);
router.put('/:id', authenticate, authorize('admin'), validateProductId, validate(productRules), ctrl.update);
router.patch('/:id/status', authenticate, authorize('admin'), validateProductId, ctrl.updateStatus);
router.delete('/:id', authenticate, authorize('admin'), validateProductId, ctrl.remove);

export default router;
