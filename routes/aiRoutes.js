const express = require('express');
const router = express.Router();
const aiAgentController = require('../controllers/aiAgentController');

router.post('/edit-file', aiAgentController.editFile);
router.post('/index-repo', aiAgentController.indexRepo);
router.post('/run-agent', aiAgentController.runAgentJob);

module.exports = router;
