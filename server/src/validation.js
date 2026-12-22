// Central request validation + normalization.
//
// Every REST body / query / params and every socket payload funnels through
// the schemas below, so one rule (and one error message) applies everywhere.
// Parsing TRANSFORMS as well as validates: strings are trimmed, emails are
// lower-cased, limits are clamped, ids are de-duplicated, booleans are parsed
// from real JSON booleans (not truthiness), and unknown keys are dropped so a
// client can never smuggle extra columns into a Prisma `data` object.
import { z } from "zod";

// Query strings can arrive as arrays (?q=a&q=b). Take the first value
// instead of failing or coercing to "a,b".
const single = (v) => (Array.isArray(v) ? v[0] : v);
const blankToUndefined = (v) => {
  const x = single(v);
  return x === "" || x === null ? undefined : x;
};

const REQUIRED = (what) => `${what} is required.`;

// ---- primitives -----------------------------------------------------------

export const id = z
  .string({ error: "Invalid id." })
  .trim()
  .min(1, "Invalid id.")
  .max(64, "Invalid id.");

export const optionalId = z.preprocess(blankToUndefined, id.optional());

// A user may be referenced by id or by @handle (profile deep links).
export const profileKey = z
  .preprocess(single, z.string({ error: "User not found." }))
  .transform((s) => s.trim())
  .refine((s) => s.length > 0 && s.length <= 64, "User not found.");

// ISO date cursor. Rejecting garbage here keeps invalid dates from reaching
// Prisma, where they used to surface as opaque 500s on some providers.
const dateCursor = (label) =>
  z
    .preprocess(single, z.string({ error: `Invalid ${label} cursor.` }))
    .refine((v) => !Number.isNaN(Date.parse(v)), `Invalid ${label} cursor.`);

// Limits stay forgiving (the app used to clamp silently): anything
// non-numeric falls back to the default, and out-of-range values are clamped
// rather than rejected, so a stale client can't break pagination.
const clampedLimit = (fallback, max) =>
  z.preprocess((v) => {
    const raw = single(v);
    if (raw === undefined || raw === null || raw === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.trunc(n), 1), max);
  }, z.number().int().min(1).max(max));

// Accept real booleans plus the "true"/"false" strings HTML form clients send.
// (`!!"false"` used to be `true` — a privacy-toggle footgun.)
export const booleanish = z.preprocess((v) => {
  if (v === true || v === "true" || v === 1 || v === "1") return true;
  if (v === false || v === "false" || v === 0 || v === "0") return false;
  return v;
}, z.boolean({ error: "Expected true or false." }));

const trimmed = (max, message) =>
  z.string({ error: message }).trim().max(max, message);

// ---- auth -----------------------------------------------------------------

const username = z
  .string({ error: REQUIRED("Username") })
  .trim()
  .min(1, REQUIRED("Username"))
  .max(32, "Username must be 32 characters or fewer.")
  .regex(/^[\p{L}\p{N}_.-]+$/u, "Username can only contain letters, numbers, dots, dashes and underscores.");

const email = z
  .string({ error: REQUIRED("Email") })
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.")
  .max(254, "Email is too long.");

const password = z
  .string({ error: REQUIRED("Password") })
  .max(128, "Password is too long.")
  .refine((value) => [...value].length >= 15, "Use at least 15 characters.")
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password exceeds 72 bytes. Use fewer characters.");

export const signupBody = z.object({
  username,
  email,
  password,
});

const accountToken = z.string().regex(/^[0-9a-f]{64}$/, "Invalid account link.");
export const accountEmailBody = z.object({ email });
export const verifyEmailBody = z.object({ token: accountToken });
export const resetPasswordBody = z.object({
  token: accountToken,
  password,
});

export const loginBody = z
  .object({
    email: email.optional(),
    password: z.string().min(1, REQUIRED("Password")).max(128, "Password is too long.").optional(),
    tempToken: z.string().trim().min(1, "Invalid sign-in token.").max(2048, "Invalid sign-in token.").optional(),
    code: z.string().trim().min(1, REQUIRED("Authentication code")).max(64, "Invalid code.").optional(),
  })
  .superRefine((v, ctx) => {
    if (v.tempToken) {
      if (!v.code) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["code"], message: REQUIRED("Authentication code") });
      }
      return;
    }
    if (!v.email) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["email"], message: REQUIRED("Email") });
    }
    if (!v.password) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["password"], message: REQUIRED("Password") });
    }
  });

const currentPassword = z
  .string({ error: REQUIRED("Password") })
  .min(1, REQUIRED("Password"))
  .max(128, "Password is too long.");

export const twoFactorSetupBody = z.object({
  password: currentPassword,
});

export const twoFactorEnableBody = z.object({
  code: z
    .string({ error: REQUIRED("Authentication code") })
    .trim()
    .min(1, REQUIRED("Authentication code"))
    .max(64, "Invalid code.")
    .transform((s) => s.replace(/\s+/g, "")),
  password: currentPassword,
});

export const passwordChangeBody = z.object({
  currentPassword,
  newPassword: password,
});

export const twoFactorDisableBody = z.object({
  code: z
    .string()
    .trim()
    .max(64, "Invalid code.")
    .transform((s) => s.replace(/\s+/g, ""))
    .optional(),
  password: z.string().min(1).max(128, "Password is too long.").optional(),
});

export const updateProfileBody = z.object({
  avatarUrl: z.union([z.string().trim().max(500, "Avatar URL is too long."), z.null()]).optional(),
  isPrivate: booleanish.optional(),
});

export const sessionParams = z.object({ id });

// ---- channels -------------------------------------------------------------

const groupName = z
  .string({ error: REQUIRED("Group name") })
  .trim()
  .min(1, REQUIRED("Group name"))
  .max(60, "Group name must be 60 characters or fewer.");

const memberIdList = z
  .array(id, { error: "Members must be a list of ids." })
  .optional()
  .default([])
  .transform((ids) => [...new Set(ids)].slice(0, 50));

export const dmBody = z.object({ userId: id, groupId: id.optional() });

export const groupBody = z.object({
  name: groupName,
  memberIds: memberIdList,
});

export const channelPatchBody = z.object({
  muted: booleanish.optional(),
  archived: booleanish.optional(),
  name: groupName.optional(),
  onlyAdminsCanAdd: booleanish.optional(),
  imageUrl: z.union([z.string().trim().max(500, "Image URL is too long."), z.null()]).optional(),
});

export const addMembersBody = z.object({
  memberIds: z
    .array(id, { error: "Members must be a list of ids." })
    .min(1, "No members given.")
    .max(50, "At most 50 members can be added at once.")
    .transform((ids) => [...new Set(ids)]),
});

export const adminBody = z.object({ userId: id });

// ---- messages -------------------------------------------------------------

const messageContent = z
  .string({ error: "Message content must be text." })
  .trim()
  .max(2000, "Message too long (max 2000).");

export const editMessageBody = z.object({ content: messageContent });

export const pinBody = z.object({ pinned: booleanish.optional() });

export const reportBody = z.object({
  reason: z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null ? null : v.trim().slice(0, 500))),
});

export const reactionBody = z.object({
  emoji: z
    .string({ error: "Emoji required." })
    .trim()
    .min(1, "Emoji required.")
    .transform((s) => Array.from(s).slice(0, 16).join("")),
});

export const pollVoteBody = z.object({ optionId: id });

export const pollCloseBody = z.object({ closed: booleanish.optional() });

const sequenceCursor = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647));

export const messageListQuery = z.object({
  limit: clampedLimit(50, 100),
  before: dateCursor("before").optional(),
  beforeId: optionalId,
  after: dateCursor("after").optional(),
  afterId: optionalId,
  around: optionalId,
  afterSequence: sequenceCursor.optional(),
  throughSequence: sequenceCursor.optional(),
});

export const messageSearchQuery = z.object({
  q: z
    .preprocess(
      (v) => (v === undefined || v === null ? "" : single(v)),
      z.string({ error: "Search text must be a string." })
    )
    .transform((s) => s.trim().slice(0, 100)),
  limit: clampedLimit(30, 50),
  channelId: optionalId,
  before: dateCursor("before").optional(),
  beforeId: optionalId,
});

// ---- route params ---------------------------------------------------------

export const channelParams = z.object({ channelId: id });
export const channelMemberParams = z.object({ channelId: id, userId: id });
export const channelReportParams = z.object({ channelId: id, reportId: id });
export const messageParams = z.object({ messageId: id });
export const userParams = z.object({ userId: id });
export const profileParams = z.object({ userId: profileKey });
export const adminReportParams = z.object({ reportId: id });

// ---- social / blocks / admin ---------------------------------------------

export const userSearchQuery = z.object({
  q: z
    .preprocess(
      (v) => (v === undefined || v === null ? "" : single(v)),
      z.string({ error: "Search text must be a string." })
    )
    .transform((s) => s.trim().replace(/^@/, "")),
});

export const adminReportsQuery = z.object({
  status: z.preprocess(
    (v) => (["DISMISSED", "RESOLVED"].includes(single(v)) ? single(v) : "OPEN"),
    z.enum(["OPEN", "DISMISSED", "RESOLVED"])
  ),
  cursor: id.optional(),
});

// ---- push -----------------------------------------------------------------

const pushEndpoint = z
  .string({ error: REQUIRED("Endpoint") })
  .trim()
  .max(2048, "Endpoint is too long.")
  .url("Invalid subscription endpoint.")
  .refine((v) => /^https?:\/\//i.test(v), "Invalid subscription endpoint.");

// Browser clients supply the endpoint, so HTTPS alone does not prevent the
// server from making requests to arbitrary hosts or private services.
export function isTrustedPushEndpoint(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return false;
    const host = url.hostname;
    return ["fcm.googleapis.com", "updates.push.services.mozilla.com", "push.services.mozilla.com"].includes(host)
      || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com");
  } catch {
    return false;
  }
}

const pushSubscription = z.object({
  endpoint: pushEndpoint.refine(isTrustedPushEndpoint, "Unsupported browser push service."),
  keys: z.object({
    p256dh: trimmed(200, "Invalid subscription.").min(1, "Invalid subscription."),
    auth: trimmed(200, "Invalid subscription.").min(1, "Invalid subscription."),
  }),
});

export const pushSubscribeBody = z.object({ subscription: pushSubscription });

export const pushUnsubscribeBody = z
  .object({
    subscription: z.object({ endpoint: pushEndpoint }).optional(),
    endpoint: pushEndpoint.optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.subscription?.endpoint && !v.endpoint) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["endpoint"], message: REQUIRED("Endpoint") });
    }
  });

// ---- socket payloads ------------------------------------------------------

// Poll text is normalized by messageOps.validatePoll (which owns the
// create-at-least-2-options rule); here we only insist on the right shape.
const pollDraft = z
  .object({
    question: z.string({ error: "The poll needs a question." }),
    options: z.array(z.string(), { error: "Poll options must be a list." }),
  })
  .passthrough();

const attachmentDraft = z
  .object({
    url: z.string(),
    name: z.string().optional(),
    mimeType: z.string(),
    size: z.number().int().positive(),
  })
  .passthrough();

export const socketSendMessage = z.object({
  channelId: id,
  content: messageContent.optional().default(""),
  clientId: z.string({ error: "A send ID is required." }).trim().min(1, "A send ID is required.").max(64, "Invalid client id."),
  attachment: z.union([attachmentDraft, z.null()]).optional(),
  replyToId: z.union([id, z.null()]).optional(),
  poll: z.union([pollDraft, z.null()]).optional(),
});

export const socketEditMessage = z.object({
  messageId: id,
  content: messageContent.optional().default(""),
});

export const socketMessageId = z.object({ messageId: id });

export const socketReaction = z.object({
  messageId: id,
  emoji: z
    .string({ error: "Emoji required." })
    .trim()
    .min(1, "Emoji required.")
    .transform((s) => Array.from(s).slice(0, 16).join("")),
});

export const socketChannel = z.object({ channelId: id });

// `memberIds` from the old client is intentionally NOT accepted: recipients
// are derived from the channel's real membership, never from the payload.
export const socketChannelCreated = z.object({
  channelId: id,
});

// ---- express middleware ---------------------------------------------------

export function formatZodError(error) {
  const issues = error.issues.map((i) => ({
    path: i.path.join("."),
    message: i.message,
  }));
  return {
    // One human-readable line for the existing UI (which reads `error`).
    error: issues[0]?.message || "Invalid request.",
    details: issues,
  };
}

// validate({ body, query, params }) → Express middleware.
// Body and params are replaced with their parsed/transformed copies; the
// query is exposed as `req.validatedQuery` because Express owns `req.query`
// as a getter (assigning to it is a TypeError in strict-mode ES modules).
export function validate(schemas) {
  return (req, res, next) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
      if (schemas.params) req.params = schemas.params.parse(req.params ?? {});
      if (schemas.query) req.validatedQuery = schemas.query.parse(req.query ?? {});
      next();
    } catch (e) {
      if (e instanceof z.ZodError) return res.status(400).json(formatZodError(e));
      next(e);
    }
  };
}

// Socket.io handlers aren't Express requests — they ack an { error } instead
// of returning a 400. Returns { data } or { error }.
export function parseSocket(schema, payload) {
  const result = schema.safeParse(payload ?? {});
  if (!result.success) return { error: formatZodError(result.error).error };
  return { data: result.data };
}

export { z };
