const express = require('express');
const multer = require('multer');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { requireJwtAuth } = require('~/server/middleware');
const {
  getContacts,
  getContact,
  createContact,
  updateContact,
  deleteContact,
  deleteContactsBulk,
  deleteAllContacts,
  getDeleteAllProgress,
  importContacts,
  getImportProgress,
  searchContactsForAI,
} = require('~/server/controllers/ContactController');

const router = express.Router();

const CONTACTS_IMPORT_TMP_DIR = path.join(os.tmpdir(), 'librechat-contacts-imports');
const parsedContactsImportMaxSize = Number.parseInt(
  String(process.env.CONTACTS_IMPORT_MAX_FILE_SIZE_BYTES ?? ''),
  10,
);
const CONTACTS_IMPORT_MAX_SIZE_BYTES =
  Number.isFinite(parsedContactsImportMaxSize) && parsedContactsImportMaxSize > 0
    ? parsedContactsImportMaxSize
    : 1024 * 1024 * 1024;

if (!fs.existsSync(CONTACTS_IMPORT_TMP_DIR)) {
  fs.mkdirSync(CONTACTS_IMPORT_TMP_DIR, { recursive: true });
}

const csvFileFilter = (req, file, callback) => {
  const originalName = String(file?.originalname ?? '').toLowerCase();
  const mimeType = String(file?.mimetype ?? '').toLowerCase();
  const isCsvByName = originalName.endsWith('.csv');
  const isCsvByMime = mimeType.includes('csv') || mimeType.includes('plain');

  if (!isCsvByName && !isCsvByMime) {
    callback(new Error('Only CSV files are allowed'));
    return;
  }

  callback(null, true);
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, CONTACTS_IMPORT_TMP_DIR),
    filename: (_req, file, callback) => {
      const extension = path.extname(String(file?.originalname ?? '')).toLowerCase();
      const safeExtension = extension === '.csv' ? extension : '.csv';
      const fileSuffix = `${Date.now()}-${Math.round(Math.random() * 1_000_000_000)}`;
      callback(null, `contacts-${fileSuffix}${safeExtension}`);
    },
  }),
  limits: { fileSize: CONTACTS_IMPORT_MAX_SIZE_BYTES },
  fileFilter: csvFileFilter,
});

const handleImportUpload = (req, res, next) => {
  upload.single('file')(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    return res.status(400).json({ message: error.message || 'Invalid file upload' });
  });
};

router.use(requireJwtAuth);

router.get('/search', searchContactsForAI);
router.get('/', getContacts);
router.delete('/bulk', deleteContactsBulk);
router.delete('/', deleteAllContacts);
router.get('/delete-all/:jobId', getDeleteAllProgress);
router.get('/:id', getContact);
router.post('/', createContact);
router.put('/:id', updateContact);
router.delete('/:id', deleteContact);
router.post('/import', handleImportUpload, importContacts);
router.get('/import/:jobId', getImportProgress);

module.exports = router;
