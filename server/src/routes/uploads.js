import { Router } from "express";
import multer from "multer";
import path from "path";
import crypto from "crypto";
import { authMiddleware } from "../middleware/auth.js";
import { UPLOAD_DIR, ALLOWED_MIMES, MAX_BYTES } from "../uploads.js";

const router = Router();
router.use(authMiddleware);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname || "").toLowerCase().slice(0, 10);
    const ext = rawExt.replace(/[^a-z0-9.]/g, "");
    cb(null, `${Date.now().toString(36)}_${crypto.randomBytes(8).toString("hex")}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new Error(`File type not allowed: ${file.mimetype || "unknown"}`));
  },
});

// POST /api/uploads — multipart { file } → { attachment }
router.post("/", (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "No file attached." });
    const f = req.file;
    res.status(201).json({
      attachment: {
        url: `/uploads/${f.filename}`,
        name: (f.originalname || "file").slice(0, 120),
        mimeType: f.mimetype,
        size: f.size,
      },
    });
  });
});

export default router;
