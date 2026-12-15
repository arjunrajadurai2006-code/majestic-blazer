import { Router } from 'express';
import * as ctrl from '../controllers/categoryController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { categoryRules, validateCategoryId } from '../validators/catalogValidators.js';

const router = Router();
router.get('/', ctrl.list);
router.get('/:id', validateCategoryId, ctrl.getById);
router.post('/', authenticate, authorize('admin'), validate(categoryRules), ctrl.create);
router.put('/:id', authenticate, authorize('admin'), validateCategoryId, ctrl.update);
router.patch('/:id/status', authenticate, authorize('admin'), validateCategoryId, ctrl.updateStatus);
router.delete('/:id', authenticate, authorize('admin'), validateCategoryId, ctrl.remove);

export default router;
