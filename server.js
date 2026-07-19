const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, ".data");
const DATA_FILE = path.join(DATA_DIR, "codes.json");
const QUESTION_BANK_FILE = path.join(ROOT_DIR, "question-bank.js");

const ADMIN_MASTER_CODE = String(process.env.ADMIN_MASTER_CODE || "").trim();
const CODE_PEPPER = String(process.env.ACTIVATION_CODE_PEPPER || "").trim();
const DEMO_ACTIVATION_CODE = String(process.env.DEMO_ACTIVATION_CODE || "").trim();

if (!ADMIN_MASTER_CODE || !CODE_PEPPER) {
    console.error("[server] ADMIN_MASTER_CODE and ACTIVATION_CODE_PEPPER are required.");
    process.exit(1);
}
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_BOUND_DEVICES = 3;
const QUIZ_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const QUIZ_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;
const ENTITLEMENT_META = Object.freeze({
    physics_up: "大学物理（上）",
    physics_down: "大学物理（下）",
    english: "大学英语"
});
const DEFAULT_ENTITLEMENTS = Object.freeze(["physics_up", "physics_down"]);

const sessions = new Map();
const quizSessions = new Map();
const quizAttempts = new Map();

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon"
};

function ensureStore() {
    if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
        fs.writeFileSync(DATA_FILE, JSON.stringify({ codes: [], auditLogs: [] }, null, 2), "utf8");
    }
}

function nowIso() {
    return new Date().toISOString();
}

function normalizeCode(code) {
    return String(code || "").trim().toUpperCase();
}

function normalizeDeviceId(deviceId) {
    return String(deviceId || "").trim().toLowerCase().slice(0, 128);
}

function normalizeEntitlementKey(rawKey) {
    const key = String(rawKey || "").trim().toLowerCase();
    if (!key) {
        return "";
    }
    if (ENTITLEMENT_META[key]) {
        return key;
    }

    if (key === "physics-up" || key === "大学物理上" || key === "大学物理（上）" || key === "大学物理(上)") {
        return "physics_up";
    }
    if (key === "physics-down" || key === "大学物理下" || key === "大学物理（下）" || key === "大学物理(下)") {
        return "physics_down";
    }
    if (key === "大学英语" || key === "english_basic" || key === "college_english") {
        return "english";
    }
    return "";
}

function normalizeEntitlements(value, fallbackToDefault) {
    const fallback = fallbackToDefault ? DEFAULT_ENTITLEMENTS : [];
    if (!Array.isArray(value)) {
        return [...fallback];
    }

    const dedup = new Set();
    const normalized = [];
    value.forEach((rawKey) => {
        const key = normalizeEntitlementKey(rawKey);
        if (!key || dedup.has(key)) {
            return;
        }
        dedup.add(key);
        normalized.push(key);
    });

    if (!normalized.length) {
        return [...fallback];
    }
    return normalized;
}

function detectSubjectKeyByTitle(titleRaw) {
    const title = String(titleRaw || "");
    if (title.includes("大学物理（上）") || title.includes("大学物理(上)") || /大学物理.*上/.test(title)) {
        return "physics_up";
    }
    if (title.includes("英语") || title.includes("大学英语") || title.includes("College English")) {
        return "english";
    }
    if (title.includes("大学物理（下）") || title.includes("大学物理(下)") || /大学物理.*下/.test(title)) {
        return "physics_down";
    }
    if (title.includes("电磁学") || title.includes("热学") || title.includes("鐢电瀛︼紙涓婏級") || title.includes("鐢电瀛︼紙涓嬶級") || title.includes("鐑")) {
        return "physics_down";
    }
    return "physics_down";
}

function stripOptionPrefix(optionText) {
    return String(optionText || "").replace(/^\s*[（(]?[A-Ea-e][）)]?\s*/, "").trim();
}

function parseCorrectIndex(answerString, index) {
    if (!answerString || index >= answerString.length) {
        return -1;
    }
    const code = answerString.charCodeAt(index);
    if (code >= 65 && code <= 69) {
        return code - 65;
    }
    return -1;
}

function shuffleInPlace(list) {
    for (let i = list.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
}

function loadQuestionBankRaw() {
    const source = fs.readFileSync(QUESTION_BANK_FILE, "utf8");
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { timeout: 1500 });
    const raw = sandbox.window && sandbox.window.questionBankRaw;
    if (!raw || !raw.sourceData || !Array.isArray(raw.sourceData.exercises)) {
        throw new Error("题库文件格式无效");
    }
    return raw;
}

function buildQuestionStore() {
    const raw = loadQuestionBankRaw();
    const answerKeys = raw.answerKeys || {};
    const exercises = raw.sourceData.exercises;
    const bySubject = {
        physics_up: [],
        physics_down: [],
        english: []
    };

    exercises.forEach((exercise) => {
        const section = String(exercise.exercise_title || "");
        const subjectKey = detectSubjectKeyByTitle(section);
        const answerString = String(answerKeys[section] || "").replace(/\s+/g, "").toUpperCase();
        const questions = Array.isArray(exercise.questions) ? exercise.questions : [];

        questions.forEach((q, idx) => {
            const number = Number(q.number || idx + 1);
            const uid = `${section}::${idx + 1}`;
            const question = {
                uid,
                subjectKey,
                section,
                number,
                id: String(q.id || `${section}-${idx + 1}`),
                content: String(q.content || ""),
                image: String(q.image || "").trim(),
                options: Array.isArray(q.options) ? q.options.map(stripOptionPrefix) : [],
                correctIndex: parseCorrectIndex(answerString, idx)
            };
            if (!bySubject[subjectKey]) {
                bySubject[subjectKey] = [];
            }
            bySubject[subjectKey].push(question);
        });
    });

    const catalog = Object.keys(bySubject).map((key) => ({
        key,
        label: ENTITLEMENT_META[key] || key,
        total: bySubject[key].length
    }));

    return { bySubject, catalog };
}

function toClientQuestion(question) {
    return {
        uid: question.uid,
        section: question.section,
        number: question.number,
        content: question.content,
        image: question.image,
        options: question.options,
        correctIndex: question.correctIndex
    };
}

const questionStore = buildQuestionStore();

function hashActivationCode(code) {
    const normalized = normalizeCode(code);
    return crypto.createHash("sha256").update(`${normalized}|${CODE_PEPPER}`).digest("hex");
}

function maskCode(code) {
    const normalized = normalizeCode(code);
    if (normalized.length < 4) {
        return "****";
    }
    return `****-****-${normalized.slice(-4)}`;
}

function safeEqual(a, b) {
    const aa = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (aa.length !== bb.length) {
        return false;
    }
    return crypto.timingSafeEqual(aa, bb);
}

function createToken() {
    return crypto.randomBytes(24).toString("hex");
}

function cleanupSessions() {
    const now = Date.now();
    for (const [token, info] of sessions.entries()) {
        if (info.expiresAt <= now) {
            sessions.delete(token);
        }
    }
}

function getSessionFromRequest(req) {
    cleanupSessions();
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) {
        return null;
    }
    const token = auth.slice("Bearer ".length).trim();
    if (!token) {
        return null;
    }
    const session = sessions.get(token);
    if (!session) {
        return null;
    }
    if (session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
    }
    return { token, session };
}

function cleanupQuizRuntime() {
    const now = Date.now();
    for (const [token, info] of quizSessions.entries()) {
        if (info.expiresAt <= now) {
            quizSessions.delete(token);
        }
    }
    for (const [attemptId, attempt] of quizAttempts.entries()) {
        if (attempt.expiresAt <= now) {
            quizAttempts.delete(attemptId);
        }
    }
}

function createQuizSession(payload) {
    cleanupQuizRuntime();
    const token = createToken();
    const expiresAt = Date.now() + QUIZ_SESSION_TTL_MS;
    quizSessions.set(token, {
        codeId: payload.codeId,
        deviceId: payload.deviceId,
        entitlements: normalizeEntitlements(payload.entitlements, true),
        expiresAt
    });
    return {
        token,
        expiresAt: new Date(expiresAt).toISOString()
    };
}

function getQuizSessionFromRequest(req) {
    cleanupQuizRuntime();
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ")) {
        return null;
    }
    const token = auth.slice("Bearer ".length).trim();
    if (!token) {
        return null;
    }
    const session = quizSessions.get(token);
    if (!session) {
        return null;
    }
    if (session.expiresAt <= Date.now()) {
        quizSessions.delete(token);
        return null;
    }
    return { token, session };
}

function createQuizAttempt(sessionToken, subjectKey, modeKey) {
    const source = Array.isArray(questionStore.bySubject[subjectKey]) ? questionStore.bySubject[subjectKey] : [];
    const ordered = source.slice();
    if (modeKey === "random") {
        shuffleInPlace(ordered);
    }

    const attemptId = createToken();
    const expiresAt = Date.now() + QUIZ_ATTEMPT_TTL_MS;
    quizAttempts.set(attemptId, {
        sessionToken,
        subjectKey,
        modeKey,
        questions: ordered,
        expiresAt
    });
    return { attemptId, total: ordered.length };
}

function getQuizAttempt(attemptId, sessionToken) {
    cleanupQuizRuntime();
    const id = String(attemptId || "").trim();
    if (!id) {
        return null;
    }
    const attempt = quizAttempts.get(id);
    if (!attempt) {
        return null;
    }
    if (attempt.expiresAt <= Date.now()) {
        quizAttempts.delete(id);
        return null;
    }
    if (attempt.sessionToken !== sessionToken) {
        return null;
    }
    return attempt;
}

function sendJson(res, statusCode, payload) {
    res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text) {
    res.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(text);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let raw = "";
        req.on("data", (chunk) => {
            raw += chunk;
            if (raw.length > 1024 * 1024) {
                reject(new Error("payload_too_large"));
            }
        });
        req.on("end", () => {
            if (!raw) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch (_error) {
                reject(new Error("invalid_json"));
            }
        });
        req.on("error", reject);
    });
}

function randomChunk(length) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let output = "";
    for (let i = 0; i < length; i += 1) {
        output += chars[Math.floor(Math.random() * chars.length)];
    }
    return output;
}

function generateCode(prefix) {
    const cleanPrefix = String(prefix || "CODE")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 8) || "CODE";
    return `${cleanPrefix}-${randomChunk(4)}-${randomChunk(4)}`;
}

function normalizeBoundDevices(boundDevices) {
    if (!Array.isArray(boundDevices)) {
        return [];
    }
    const seen = new Set();
    const normalized = [];
    for (const item of boundDevices) {
        const id = normalizeDeviceId(item && item.deviceId);
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        normalized.push({
            deviceId: id,
            firstSeenAt: item && item.firstSeenAt ? String(item.firstSeenAt) : nowIso(),
            lastSeenAt: item && item.lastSeenAt ? String(item.lastSeenAt) : nowIso(),
            userAgent: item && item.userAgent ? String(item.userAgent).slice(0, 300) : ""
        });
    }
    return normalized;
}

function normalizeMaxUses(value) {
    if (value === undefined || value === null || value === "") {
        return 9999;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
        return 9999;
    }
    return Math.max(0, Math.min(9999, Math.floor(num)));
}

function normalizeMaxDevices(value) {
    if (value === undefined || value === null || value === "") {
        return MAX_BOUND_DEVICES;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) {
        return MAX_BOUND_DEVICES;
    }
    return Math.max(0, Math.min(1000, Math.floor(num)));
}

function ensureCodeRecordDefaults(record) {
    if (!record || typeof record !== "object") {
        return;
    }

    if (!Number.isFinite(record.usesCount) || record.usesCount < 0) {
        record.usesCount = 0;
    }

    record.maxUses = normalizeMaxUses(record.maxUses);

    record.maxDevices = normalizeMaxDevices(record.maxDevices);
    record.boundDevices = normalizeBoundDevices(record.boundDevices);
    record.entitlements = normalizeEntitlements(record.entitlements, true);
}

function loadStore() {
    ensureStore();
    try {
        const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
        const store = {
            codes: Array.isArray(parsed.codes) ? parsed.codes : [],
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : []
        };

        let changed = false;
        store.codes.forEach((record) => {
            const before = JSON.stringify({
                usesCount: record.usesCount,
                maxUses: record.maxUses,
                maxDevices: record.maxDevices,
                boundDevices: record.boundDevices,
                entitlements: record.entitlements
            });
            ensureCodeRecordDefaults(record);
            const after = JSON.stringify({
                usesCount: record.usesCount,
                maxUses: record.maxUses,
                maxDevices: record.maxDevices,
                boundDevices: record.boundDevices,
                entitlements: record.entitlements
            });
            if (before !== after) {
                changed = true;
            }
        });

        if (changed) {
            saveStore(store);
        }
        return store;
    } catch (_error) {
        return { codes: [], auditLogs: [] };
    }
}

function saveStore(store) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf8");
}

function codeUsable(record) {
    if (!record || record.status !== "active") {
        return false;
    }
    if (record.expiresAt) {
        const exp = Date.parse(record.expiresAt);
        if (!Number.isNaN(exp) && exp <= Date.now()) {
            return false;
        }
    }
    if (Number.isFinite(record.maxUses) && record.maxUses > 0 && record.usesCount >= record.maxUses) {
        return false;
    }
    return true;
}

function isDemoActivationCode(code) {
    return !!DEMO_ACTIVATION_CODE && normalizeCode(code) === normalizeCode(DEMO_ACTIVATION_CODE);
}

function sendDemoActivation(res, deviceId, message) {
    const quizAuth = createQuizSession({
        codeId: "hr-demo",
        deviceId,
        entitlements: DEFAULT_ENTITLEMENTS
    });

    return sendJson(res, 200, {
        ok: true,
        message,
        codeId: "hr-demo",
        remainingUses: null,
        boundDevicesCount: 0,
        maxDevices: 0,
        isNewDevice: false,
        entitlements: [...DEFAULT_ENTITLEMENTS],
        quizToken: quizAuth.token,
        quizTokenExpiresAt: quizAuth.expiresAt
    });
}
function sanitizedCodeRecord(record) {
    ensureCodeRecordDefaults(record);
    return {
        id: record.id,
        codeMask: record.codeMask,
        prefix: record.prefix,
        status: record.status,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
        maxUses: record.maxUses,
        usesCount: record.usesCount,
        note: record.note || "",
        lastUsedAt: record.lastUsedAt || null,
        maxDevices: record.maxDevices,
        boundDevicesCount: record.boundDevices.length,
        entitlements: [...record.entitlements]
    };
}

function sanitizedBoundDevices(record) {
    ensureCodeRecordDefaults(record);
    return record.boundDevices.map((item, index) => {
        const rawId = String(item.deviceId || "");
        const maskedId = rawId.length <= 10
            ? rawId
            : `${rawId.slice(0, 6)}...${rawId.slice(-4)}`;
        return {
            index: index + 1,
            deviceId: rawId,
            deviceIdMasked: maskedId,
            firstSeenAt: item.firstSeenAt || null,
            lastSeenAt: item.lastSeenAt || null,
            userAgent: item.userAgent || ""
        };
    });
}

async function handleApi(req, res, urlObj) {
    const { pathname } = urlObj;

    if (req.method === "GET" && pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, time: nowIso() });
    }

    if (req.method === "POST" && pathname === "/api/admin/login") {
        let body = {};
        try {
            body = await readBody(req);
        } catch (_error) {
            return sendJson(res, 400, { ok: false, message: "请求体无效" });
        }

        const inputCode = normalizeCode(body.masterCode);
        const expected = normalizeCode(ADMIN_MASTER_CODE);
        if (!safeEqual(inputCode, expected)) {
            return sendJson(res, 401, { ok: false, message: "后台主激活码错误" });
        }

        const token = createToken();
        const expiresAt = Date.now() + SESSION_TTL_MS;
        sessions.set(token, { role: "admin", expiresAt });
        return sendJson(res, 200, {
            ok: true,
            token,
            expiresAt: new Date(expiresAt).toISOString()
        });
    }

    if (req.method === "POST" && pathname === "/api/activate") {
        let body = {};
        try {
            body = await readBody(req);
        } catch (_error) {
            return sendJson(res, 400, { ok: false, message: "请求体无效" });
        }

        const code = normalizeCode(body.code);
        if (!code) {
            return sendJson(res, 400, { ok: false, message: "激活码不能为空" });
        }

        const deviceId = normalizeDeviceId(body.deviceId);
        if (!deviceId) {
            return sendJson(res, 400, { ok: false, message: "设备标识不能为空" });
        }

        if (isDemoActivationCode(code)) {
            return sendDemoActivation(res, deviceId, "激活成功");
        }
        const store = loadStore();
        const digest = hashActivationCode(code);
        const target = store.codes.find((item) => item.codeHash === digest);

        if (!target) {
            return sendJson(res, 401, { ok: false, message: "激活码无效" });
        }

        ensureCodeRecordDefaults(target);

        if (!codeUsable(target)) {
            return sendJson(res, 403, { ok: false, message: "激活码已失效或次数已用尽" });
        }

        const now = nowIso();
        const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);
        const existingDevice = target.boundDevices.find((item) => item.deviceId === deviceId);

        if (!existingDevice && target.maxDevices > 0 && target.boundDevices.length >= target.maxDevices) {
            return sendJson(res, 403, { ok: false, message: "激活码无效或设备数已达上限" });
        }

        if (existingDevice) {
            existingDevice.lastSeenAt = now;
            if (userAgent) {
                existingDevice.userAgent = userAgent;
            }
        } else {
            target.boundDevices.push({
                deviceId,
                firstSeenAt: now,
                lastSeenAt: now,
                userAgent
            });
        }

        target.usesCount += 1;
        target.lastUsedAt = now;
        saveStore(store);

        const remaining = Number.isFinite(target.maxUses) && target.maxUses > 0
            ? Math.max(0, target.maxUses - target.usesCount)
            : null;
        const quizAuth = createQuizSession({
            codeId: target.id,
            deviceId,
            entitlements: target.entitlements
        });

        return sendJson(res, 200, {
            ok: true,
            message: "激活成功",
            codeId: target.id,
            remainingUses: remaining,
            boundDevicesCount: target.boundDevices.length,
            maxDevices: target.maxDevices,
            isNewDevice: !existingDevice,
            entitlements: [...target.entitlements],
            quizToken: quizAuth.token,
            quizTokenExpiresAt: quizAuth.expiresAt
        });
    }

    if (req.method === "POST" && pathname === "/api/activate/check") {
        let body = {};
        try {
            body = await readBody(req);
        } catch (_error) {
            return sendJson(res, 400, { ok: false, message: "请求体无效" });
        }

        const code = normalizeCode(body.code);
        if (!code) {
            return sendJson(res, 400, { ok: false, message: "激活码不能为空" });
        }

        const deviceId = normalizeDeviceId(body.deviceId);
        if (!deviceId) {
            return sendJson(res, 400, { ok: false, message: "设备标识不能为空" });
        }

        if (isDemoActivationCode(code)) {
            return sendDemoActivation(res, deviceId, "校验通过");
        }
        const store = loadStore();
        const digest = hashActivationCode(code);
        const target = store.codes.find((item) => item.codeHash === digest);

        if (!target) {
            return sendJson(res, 401, { ok: false, message: "激活码无效" });
        }

        ensureCodeRecordDefaults(target);

        if (!codeUsable(target)) {
            return sendJson(res, 403, { ok: false, message: "激活码已失效或次数已用尽" });
        }

        const now = nowIso();
        const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);
        const existingDevice = target.boundDevices.find((item) => item.deviceId === deviceId);

        if (!existingDevice) {
            return sendJson(res, 403, { ok: false, message: "设备未绑定，请重新输入激活码" });
        }

        existingDevice.lastSeenAt = now;
        if (userAgent) {
            existingDevice.userAgent = userAgent;
        }
        saveStore(store);
        const quizAuth = createQuizSession({
            codeId: target.id,
            deviceId,
            entitlements: target.entitlements
        });

        return sendJson(res, 200, {
            ok: true,
            message: "校验通过",
            codeId: target.id,
            boundDevicesCount: target.boundDevices.length,
            maxDevices: target.maxDevices,
            entitlements: [...target.entitlements],
            quizToken: quizAuth.token,
            quizTokenExpiresAt: quizAuth.expiresAt
        });
    }

    if (pathname.startsWith("/api/quiz/")) {
        const auth = getQuizSessionFromRequest(req);
        if (!auth) {
            return sendJson(res, 401, { ok: false, message: "题库会话已过期，请重新登录" });
        }

        if (req.method === "GET" && pathname === "/api/quiz/catalog") {
            const allowed = questionStore.catalog
                .filter((item) => auth.session.entitlements.includes(item.key))
                .map((item) => ({
                    key: item.key,
                    label: item.label,
                    total: item.total
                }));
            return sendJson(res, 200, { ok: true, items: allowed });
        }

        if (req.method === "POST" && pathname === "/api/quiz/start") {
            let body = {};
            try {
                body = await readBody(req);
            } catch (_error) {
                return sendJson(res, 400, { ok: false, message: "请求体无效" });
            }

            const subjectKey = normalizeEntitlementKey(body.subjectKey);
            if (!subjectKey) {
                return sendJson(res, 400, { ok: false, message: "科目参数无效" });
            }
            if (!auth.session.entitlements.includes(subjectKey)) {
                return sendJson(res, 403, { ok: false, message: "当前激活码未开通该科目" });
            }

            const source = questionStore.bySubject[subjectKey] || [];
            if (!source.length) {
                return sendJson(res, 404, { ok: false, message: "该科目暂无题目数据" });
            }

            const modeKey = String(body.modeKey || "").toLowerCase() === "random" ? "random" : "seq";
            const attempt = createQuizAttempt(auth.token, subjectKey, modeKey);
            return sendJson(res, 200, {
                ok: true,
                attemptId: attempt.attemptId,
                total: attempt.total,
                subjectKey,
                subjectLabel: ENTITLEMENT_META[subjectKey] || subjectKey,
                modeKey
            });
        }

        if (req.method === "GET" && pathname === "/api/quiz/question") {
            const attemptId = String(urlObj.searchParams.get("attemptId") || "");
            const rawIndex = Number(urlObj.searchParams.get("index"));
            if (!attemptId || !Number.isInteger(rawIndex)) {
                return sendJson(res, 400, { ok: false, message: "题目参数无效" });
            }

            const attempt = getQuizAttempt(attemptId, auth.token);
            if (!attempt) {
                return sendJson(res, 404, { ok: false, message: "练习会话不存在或已过期" });
            }
            if (rawIndex < 0 || rawIndex >= attempt.questions.length) {
                return sendJson(res, 400, { ok: false, message: "题号超出范围" });
            }

            const question = attempt.questions[rawIndex];
            return sendJson(res, 200, {
                ok: true,
                attemptId,
                index: rawIndex,
                total: attempt.questions.length,
                question: toClientQuestion(question)
            });
        }

        if (req.method === "POST" && pathname === "/api/quiz/answer") {
            let body = {};
            try {
                body = await readBody(req);
            } catch (_error) {
                return sendJson(res, 400, { ok: false, message: "请求体无效" });
            }

            const attemptId = String(body.attemptId || "");
            const index = Number(body.index);
            const choice = Number(body.choice);
            if (!attemptId || !Number.isInteger(index) || !Number.isInteger(choice)) {
                return sendJson(res, 400, { ok: false, message: "答题参数无效" });
            }

            const attempt = getQuizAttempt(attemptId, auth.token);
            if (!attempt) {
                return sendJson(res, 404, { ok: false, message: "练习会话不存在或已过期" });
            }
            if (index < 0 || index >= attempt.questions.length) {
                return sendJson(res, 400, { ok: false, message: "题号超出范围" });
            }

            const question = attempt.questions[index];
            const correctIndex = Number(question.correctIndex);
            return sendJson(res, 200, {
                ok: true,
                attemptId,
                index,
                correctIndex,
                correct: correctIndex >= 0 && choice === correctIndex
            });
        }

        return sendJson(res, 404, { ok: false, message: "接口不存在" });
    }

    if (pathname.startsWith("/api/admin/")) {
        const auth = getSessionFromRequest(req);
        if (!auth) {
            return sendJson(res, 401, { ok: false, message: "未登录或会话已过期" });
        }

        if (req.method === "GET" && pathname === "/api/admin/codes") {
            const store = loadStore();
            const list = [...store.codes]
                .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
                .map(sanitizedCodeRecord);
            return sendJson(res, 200, { ok: true, items: list });
        }

        if (req.method === "POST" && pathname === "/api/admin/codes") {
            let body = {};
            try {
                body = await readBody(req);
            } catch (_error) {
                return sendJson(res, 400, { ok: false, message: "请求体无效" });
            }

            const countRaw = Number(body.count || 1);
            const count = Number.isFinite(countRaw) ? Math.max(1, Math.min(100, Math.floor(countRaw))) : 1;
            const prefix = String(body.prefix || "QC");
            const note = String(body.note || "").trim().slice(0, 120);

            const maxUses = normalizeMaxUses(body.maxUses);
            const maxDevices = normalizeMaxDevices(body.maxDevices);
            const entitlements = normalizeEntitlements(body.entitlements, false);
            if (!entitlements.length) {
                return sendJson(res, 400, { ok: false, message: "请至少选择一个可见科目" });
            }

            let expiresAt = null;
            if (body.expiresAt) {
                const parsed = Date.parse(body.expiresAt);
                if (Number.isNaN(parsed)) {
                    return sendJson(res, 400, { ok: false, message: "过期时间格式无效" });
                }
                expiresAt = new Date(parsed).toISOString();
            }

            const store = loadStore();
            const created = [];
            const usedHashes = new Set(store.codes.map((item) => item.codeHash));

            for (let i = 0; i < count; i += 1) {
                let code = "";
                let digest = "";
                do {
                    code = generateCode(prefix);
                    digest = hashActivationCode(code);
                } while (usedHashes.has(digest));

                usedHashes.add(digest);
                const record = {
                    id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex"),
                    codeHash: digest,
                    codeMask: maskCode(code),
                    prefix: prefix.toUpperCase(),
                    status: "active",
                    createdAt: nowIso(),
                    expiresAt,
                    maxUses,
                    usesCount: 0,
                    note,
                    lastUsedAt: null,
                    maxDevices,
                    boundDevices: [],
                    entitlements: [...entitlements]
                };

                store.codes.push(record);
                created.push({
                    id: record.id,
                    code,
                    expiresAt: record.expiresAt,
                    maxUses: record.maxUses,
                    note: record.note,
                    maxDevices: record.maxDevices,
                    entitlements: [...record.entitlements]
                });
            }

            saveStore(store);
            return sendJson(res, 200, { ok: true, created });
        }

        if (req.method === "GET" && pathname.startsWith("/api/admin/codes/") && pathname.endsWith("/devices")) {
            const parts = pathname.split("/");
            const id = parts[4] || "";
            if (!id) {
                return sendJson(res, 400, { ok: false, message: "缺少激活码 ID" });
            }

            const store = loadStore();
            const target = store.codes.find((item) => item.id === id);
            if (!target) {
                return sendJson(res, 404, { ok: false, message: "激活码不存在" });
            }

            const devices = sanitizedBoundDevices(target);
            return sendJson(res, 200, {
                ok: true,
                codeId: target.id,
                codeMask: target.codeMask,
                devices
            });
        }

        if (req.method === "POST" && pathname.startsWith("/api/admin/codes/") && pathname.endsWith("/revoke")) {
            const parts = pathname.split("/");
            const id = parts[4] || "";
            if (!id) {
                return sendJson(res, 400, { ok: false, message: "缺少激活码 ID" });
            }

            const store = loadStore();
            const target = store.codes.find((item) => item.id === id);
            if (!target) {
                return sendJson(res, 404, { ok: false, message: "激活码不存在" });
            }

            target.status = "revoked";
            saveStore(store);
            return sendJson(res, 200, { ok: true, item: sanitizedCodeRecord(target) });
        }
    }

    return sendJson(res, 404, { ok: false, message: "接口不存在" });
}

function secureResolve(filePath) {
    const decoded = decodeURIComponent(filePath);
    const safePath = decoded === "/" ? "/index.html" : decoded;
    let resolved = path.normalize(path.join(ROOT_DIR, safePath));
    if (!resolved.startsWith(ROOT_DIR)) {
        return null;
    }
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        resolved = path.join(resolved, "index.html");
    }
    return resolved;
}

function serveStatic(req, res, pathname) {
    let requestPath = pathname;
    if (requestPath === "/admin") {
        requestPath = "/admin.html";
    }
    if (requestPath === "/question-bank.js") {
        return sendText(res, 404, "Not Found");
    }

    const filePath = secureResolve(requestPath);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        return sendText(res, 404, "Not Found");
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    const stream = fs.createReadStream(filePath);

    res.writeHead(200, { "Content-Type": mime });
    stream.pipe(res);
    stream.on("error", () => {
        sendText(res, 500, "Internal Server Error");
    });
    return undefined;
}

const server = http.createServer(async (req, res) => {
    try {
        const host = req.headers.host || `127.0.0.1:${PORT}`;
        const urlObj = new URL(req.url, `http://${host}`);

        if (req.method === "OPTIONS") {
            res.writeHead(204);
            res.end();
            return;
        }

        if (urlObj.pathname.startsWith("/api/")) {
            await handleApi(req, res, urlObj);
            return;
        }

        serveStatic(req, res, urlObj.pathname);
    } catch (_error) {
        sendJson(res, 500, { ok: false, message: "服务内部错误" });
    }
});

server.listen(PORT, () => {
    ensureStore();
    console.log(`[server] http://127.0.0.1:${PORT}`);
    console.log("[server] 后台入口: /admin");
});
