import { Router } from "express";
import multer from "multer";
import crypto from "crypto";
import { unlink } from "node:fs/promises";
import { authMiddleware } from "../middleware/auth.js";
import {
  UPLOAD_DIR,
  ALLOWED_MIMES,
  EXT_FOR_MIME,
  MAX_BYTES,
  sniffMime,
  mimeMatches,
  DURABLE_UPLOADS,
  persistUpload,
} from "../uploads.js";

const router = Router();
router.use(authMiddleware);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    // extension comes from the allow-listed mime, never the user's filename
    const ext = EXT_FOR_MIME.get(file.mimetype);
    if (!ext) return cb(new Error(`File type not allowed: ${file.mimetype || "unknown"}`));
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
  const expectedOwner = req.get("X-Catch-Up-Account");
  if (expectedOwner && expectedOwner !== req.user.id) {
    return res.status(409).json({ error: "Sign back in to the account that queued this file, then retry." });
  }
  upload.single("file")(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "No file attached." });
    const f = req.file;
    const discardStage = () => unlink(f.path).catch(() => {});
    if (!f.size) {
      await discardStage();
      return res.status(400).json({ error: "File is empty." });
    }
    try {
      // The multipart Content-Type is client-controlled. Verify the bytes
      // agree before accepting the file; otherwise a forged "image/png"
      // could be arbitrary content behind a safe extension.
      const actual = sniffMime(f.path);
      if (!mimeMatches(f.mimetype, actual)) {
        await discardStage();
        return res.status(400).json({ error: "File content doesn't match its type." });
      }
      await persistUpload({
        filename: f.filename,
        uploaderId: req.user.id,
        mimeType: f.mimetype,
        size: f.size,
      }, f.path);
      if (DURABLE_UPLOADS) await discardStage();
      res.status(201).json({
        attachment: {
          url: `/uploads/${f.filename}`,
          name: (f.originalname || "file").slice(0, 120),
          mimeType: f.mimetype,
          size: f.size,
        },
      });
    } catch (e) {
      await discardStage();
      if (e.code === "UPLOAD_QUOTA") return res.status(413).json({ error: e.message });
      if (e.code === "UPLOAD_STORAGE_UNAVAILABLE") return res.status(503).json({ error: e.message, code: e.code, storageIssue: e.storageIssue });
      console.error("upload failed", e);
      res.status(500).json({ error: "Upload failed." });
    }
  });
});

export default router;
