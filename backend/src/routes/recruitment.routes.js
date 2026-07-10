/**
 * src/routes/recruitment.routes.js
 * Mount this in your server.js (see integration note below).
 */
const express = require('express');
const multer = require('multer');
const controller = require('../controllers/recruitmentController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB, matches your advertisement doc limit
});

const router = express.Router();

router.post('/jd', upload.single('file'), controller.uploadJD);
router.post('/criteria', controller.updateCriteria);
router.post('/candidates', upload.single('file'), controller.uploadCandidates);
router.post('/evaluate', controller.evaluate);
router.get('/export/:sessionId', controller.exportResults);

// Bulk screening: Excel upload → AI evaluation → results stored as AiMatchResult records
const bulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB for large candidate exports
});
router.post('/bulk-screen', bulkUpload.single('file'), controller.bulkScreen);

module.exports = router;
