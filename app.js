document.addEventListener("DOMContentLoaded", () => {
    const views = {
        login: document.getElementById("loginView"),
        home: document.getElementById("homeView"),
        quiz: document.getElementById("quizView")
    };

    const loginForm = document.getElementById("loginForm");
    const activationInput = document.getElementById("activationCode");
    const errorMsg = document.getElementById("errorMsg");
    const logoutBtn = document.getElementById("logoutBtn");
    const noAccessHint = document.getElementById("noAccessHint");

    const quizSubjectDisplay = document.getElementById("quizSubjectDisplay");
    const quizModeDisplay = document.getElementById("quizModeDisplay");
    const questionBadge = document.getElementById("questionBadge");
    const questionTitle = document.getElementById("questionTitle");
    const questionMediaWrap = document.getElementById("questionMediaWrap");
    const questionImageBtn = document.getElementById("questionImageBtn");
    const questionImage = document.getElementById("questionImage");
    const optionsGroup = document.getElementById("optionsGroup");
    const questionCanvas = document.querySelector(".question-canvas");
    const nextQuestionBtn = document.getElementById("nextQuestionBtn");
    const backToHomeBtn = document.getElementById("backToHomeBtn");
    const questionNavBar = document.getElementById("questionNavBar");
    const quizMenuBtn = document.getElementById("quizMenuBtn");
    const quizMenuPanel = document.getElementById("quizMenuPanel");
    const menuSmoothModeBtn = document.getElementById("menuSmoothModeBtn");
    const menuRestartBtn = document.getElementById("menuRestartBtn");
    const confirmResetModal = document.getElementById("confirmResetModal");
    const cancelResetBtn = document.getElementById("cancelResetBtn");
    const confirmResetBtn = document.getElementById("confirmResetBtn");
    const imagePreviewModal = document.getElementById("imagePreviewModal");
    const imagePreviewImg = document.getElementById("imagePreviewImg");
    const closeImagePreviewBtn = document.getElementById("closeImagePreviewBtn");

    const QUIZ_PROGRESS_KEY = "quiz_progress_v3";
    const AUTH_STATE_KEY = "quiz_auth_state_v2";
    const DEVICE_ID_KEY = "quiz_device_id_v1";
    const UI_PERF_PREF_KEY = "ui_perf_pref_v1";
    const DEFAULT_ENTITLEMENTS = ["physics_up", "physics_down"];
    const SUBJECT_KEYS_WITH_PERMISSION = ["physics_up", "physics_down", "english"];
    const SUBJECT_META = {
        physics_up: { label: "大学物理（上）" },
        physics_down: { label: "大学物理（下）" },
        english: { label: "大学英语" }
    };

    const quizState = {
        attemptId: "",
        total: 0,
        subjectLabel: "",
        modeLabel: "",
        subjectKey: "",
        modeKey: "seq",
        currentIndex: 0,
        questionCache: {},
        answers: {},
        revealed: {},
        correctIndexMap: {},
        answering: {}
    };

    let currentEntitlements = new Set(DEFAULT_ENTITLEMENTS);
    const uiPerfState = {
        preference: "auto",
        active: false,
        samples: [],
        reason: "",
        watcherBound: false
    };

    function typesetMath() {
        if (window.MathJax && typeof window.MathJax.typesetPromise === "function") {
            if (typeof window.MathJax.typesetClear === "function") {
                window.MathJax.typesetClear();
            }
            window.MathJax.typesetPromise([questionTitle, optionsGroup]).catch(() => {});
        }
    }

    function navigateTo(viewName) {
        Object.values(views).forEach((view) => {
            if (view) {
                view.classList.remove("active");
            }
        });
        if (views[viewName]) {
            views[viewName].classList.add("active");
        }
    }

    function setError(message) {
        if (errorMsg) {
            errorMsg.textContent = message || "";
        }
    }

    function readUiPerfPreference() {
        try {
            const raw = String(localStorage.getItem(UI_PERF_PREF_KEY) || "").trim().toLowerCase();
            if (raw === "auto" || raw === "lite" || raw === "full") {
                return raw;
            }
        } catch (_error) {}
        return "auto";
    }

    function saveUiPerfPreference(mode) {
        const normalized = mode === "lite" || mode === "full" ? mode : "auto";
        try {
            localStorage.setItem(UI_PERF_PREF_KEY, normalized);
        } catch (_error) {}
    }

    function getConnectionQualityHint() {
        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (!conn) {
            return { weak: false, reason: "" };
        }
        const type = String(conn.effectiveType || "").toLowerCase();
        const rtt = Number(conn.rtt || 0);
        const weakType = type === "slow-2g" || type === "2g";
        const weakRtt = Number.isFinite(rtt) && rtt >= 260;
        if (conn.saveData) {
            return { weak: true, reason: "save-data" };
        }
        if (weakType) {
            return { weak: true, reason: `network-${type}` };
        }
        if (weakRtt) {
            return { weak: true, reason: `network-rtt-${rtt}` };
        }
        return { weak: false, reason: "" };
    }

    function getDevicePerformanceHint() {
        const memory = Number(navigator.deviceMemory || 0);
        const cores = Number(navigator.hardwareConcurrency || 0);
        const weakMemory = Number.isFinite(memory) && memory > 0 && memory <= 4;
        const weakCpu = Number.isFinite(cores) && cores > 0 && cores <= 4;
        if (weakMemory && weakCpu) {
            return { weak: true, reason: `device-${memory}g-${cores}c` };
        }
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return { weak: true, reason: "reduced-motion" };
        }
        return { weak: false, reason: "" };
    }

    function getLatencyHint() {
        if (!uiPerfState.samples.length) {
            return { weak: false, reason: "" };
        }
        const values = uiPerfState.samples.slice();
        const avg = values.reduce((sum, item) => sum + item, 0) / values.length;
        const slowCount = values.filter((value) => value >= 900).length;
        if (avg >= 700 || slowCount >= 3) {
            return { weak: true, reason: `latency-avg-${Math.round(avg)}` };
        }
        return { weak: false, reason: "" };
    }

    function updateSmoothModeButton() {
        if (!menuSmoothModeBtn) {
            return;
        }
        let text = "流畅模式：自动";
        if (uiPerfState.preference === "lite") {
            text = "流畅模式：强制开启";
        } else if (uiPerfState.preference === "full") {
            text = "流畅模式：强制关闭";
        } else if (uiPerfState.active) {
            text = "流畅模式：自动（已开启）";
        } else {
            text = "流畅模式：自动（未开启）";
        }
        menuSmoothModeBtn.textContent = text;
        menuSmoothModeBtn.setAttribute("data-mode", uiPerfState.preference);
        menuSmoothModeBtn.classList.toggle("active", uiPerfState.active);
    }

    function setLiteUiActive(active, reason) {
        const nextActive = !!active;
        uiPerfState.active = nextActive;
        uiPerfState.reason = reason || "";
        document.body.classList.toggle("lite-ui", nextActive);
        updateSmoothModeButton();
    }

    function evaluateAdaptiveUi(triggerReason) {
        let active = false;
        let reason = triggerReason || "";
        if (uiPerfState.preference === "lite") {
            active = true;
            reason = "manual-lite";
        } else if (uiPerfState.preference === "full") {
            active = false;
            reason = "manual-full";
        } else {
            const connection = getConnectionQualityHint();
            const device = getDevicePerformanceHint();
            const latency = getLatencyHint();
            active = connection.weak || device.weak || latency.weak;
            reason = connection.reason || latency.reason || device.reason || triggerReason || "auto";
        }
        setLiteUiActive(active, reason);
    }

    function recordApiLatency(durationMs) {
        if (!Number.isFinite(durationMs)) {
            return;
        }
        uiPerfState.samples.push(durationMs);
        if (uiPerfState.samples.length > 12) {
            uiPerfState.samples.shift();
        }
        if (uiPerfState.preference === "auto") {
            evaluateAdaptiveUi("latency-sample");
        }
    }

    function initAdaptiveUiMode() {
        uiPerfState.preference = readUiPerfPreference();
        evaluateAdaptiveUi("init");

        const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (conn && typeof conn.addEventListener === "function" && !uiPerfState.watcherBound) {
            conn.addEventListener("change", () => {
                if (uiPerfState.preference === "auto") {
                    evaluateAdaptiveUi("network-change");
                }
            });
            uiPerfState.watcherBound = true;
        }
    }

    function updateAppHeightVar() {
        const height = window.innerHeight || document.documentElement.clientHeight || 0;
        if (height > 0) {
            document.documentElement.style.setProperty("--app-height", `${height}px`);
        }
    }
    function scrollToQuestionTop(immediate) {
        const behavior = immediate ? "auto" : "smooth";
        if (questionCanvas && typeof questionCanvas.scrollTo === "function") {
            questionCanvas.scrollTo({ top: 0, behavior });
            return;
        }
        if (views.quiz && typeof views.quiz.scrollTo === "function") {
            views.quiz.scrollTo({ top: 0, behavior });
        }
        const anchor = questionBadge || questionTitle;
        if (anchor && typeof anchor.scrollIntoView === "function") {
            anchor.scrollIntoView({ behavior, block: "start", inline: "nearest" });
        }
    }

    function normalizeCode(code) {
        return String(code || "").trim().toUpperCase();
    }

    function normalizeDeviceId(deviceId) {
        return String(deviceId || "").trim().toLowerCase().slice(0, 128);
    }

    function normalizeEntitlements(rawList) {
        if (!Array.isArray(rawList)) {
            return DEFAULT_ENTITLEMENTS.slice();
        }

        const seen = new Set();
        const list = [];
        rawList.forEach((rawKey) => {
            const key = String(rawKey || "").trim().toLowerCase();
            let normalized = "";
            if (key === "physics_up" || key === "physics-up" || key === "大学物理（上）" || key === "大学物理(上)") {
                normalized = "physics_up";
            } else if (key === "physics_down" || key === "physics-down" || key === "大学物理（下）" || key === "大学物理(下)") {
                normalized = "physics_down";
            } else if (key === "english" || key === "大学英语" || key === "college_english") {
                normalized = "english";
            }

            if (!normalized || seen.has(normalized)) {
                return;
            }
            seen.add(normalized);
            list.push(normalized);
        });

        return list.length ? list : DEFAULT_ENTITLEMENTS.slice();
    }

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function hasSubjectAccess(subjectKey) {
        if (!SUBJECT_KEYS_WITH_PERMISSION.includes(subjectKey)) {
            return true;
        }
        return currentEntitlements.has(subjectKey);
    }

    function subjectLabelFromKey(subjectKey) {
        return (SUBJECT_META[subjectKey] && SUBJECT_META[subjectKey].label) || subjectKey || "题库";
    }

    function modeLabelFromKey(modeKey) {
        return modeKey === "random" ? "随机模式" : "顺序模式";
    }

    function subjectKeyFromInput(subjectText) {
        const text = String(subjectText || "");
        if (text.includes("大学英语") || text.includes("英语") || text.includes("College English")) {
            return "english";
        }
        if (text.includes("大学物理（下）") || text.includes("大学物理(下)") || /大学物理.*下/.test(text)) {
            return "physics_down";
        }
        if (text.includes("大学物理（上）") || text.includes("大学物理(上)") || /大学物理.*上/.test(text)) {
            return "physics_up";
        }
        return "";
    }

    function modeKeyFromInput(modeText) {
        const text = String(modeText || "");
        return text.includes("随机") || text.toLowerCase().includes("random") ? "random" : "seq";
    }

    function generateDeviceId() {
        if (window.crypto && typeof window.crypto.randomUUID === "function") {
            return window.crypto.randomUUID();
        }
        const rand = Math.random().toString(36).slice(2, 10);
        return `dev-${Date.now().toString(36)}-${rand}`;
    }

    function getOrCreateDeviceId() {
        let deviceId = "";
        try {
            deviceId = normalizeDeviceId(localStorage.getItem(DEVICE_ID_KEY));
            if (!deviceId) {
                deviceId = normalizeDeviceId(generateDeviceId());
                localStorage.setItem(DEVICE_ID_KEY, deviceId);
            }
        } catch (_error) {
            deviceId = normalizeDeviceId(generateDeviceId());
        }
        return deviceId;
    }

    function readAuthState() {
        try {
            const raw = localStorage.getItem(AUTH_STATE_KEY);
            if (!raw) {
                return null;
            }
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== "object") {
                return null;
            }

            const code = normalizeCode(parsed.code);
            const deviceId = normalizeDeviceId(parsed.deviceId);
            if (!code || !deviceId) {
                return null;
            }

            return {
                code,
                deviceId,
                entitlements: normalizeEntitlements(parsed.entitlements),
                quizToken: String(parsed.quizToken || "").trim(),
                quizTokenExpiresAt: String(parsed.quizTokenExpiresAt || "").trim(),
                savedAt: Number(parsed.savedAt || 0)
            };
        } catch (_error) {
            return null;
        }
    }

    function saveAuthState(state) {
        const payload = {
            code: normalizeCode(state && state.code),
            deviceId: normalizeDeviceId(state && state.deviceId),
            entitlements: normalizeEntitlements(state && state.entitlements),
            quizToken: String((state && state.quizToken) || "").trim(),
            quizTokenExpiresAt: String((state && state.quizTokenExpiresAt) || "").trim(),
            savedAt: Date.now()
        };
        try {
            localStorage.setItem(AUTH_STATE_KEY, JSON.stringify(payload));
        } catch (_error) {}
    }

    function clearAuthState() {
        try {
            localStorage.removeItem(AUTH_STATE_KEY);
        } catch (_error) {}
    }

    function clearQuizProgress() {
        try {
            localStorage.removeItem(QUIZ_PROGRESS_KEY);
        } catch (_error) {}
    }
    function parseAnswerMap(rawMap, maxIndex) {
        const map = {};
        if (!rawMap || typeof rawMap !== "object") {
            return map;
        }
        Object.keys(rawMap).forEach((key) => {
            const idx = Number(key);
            const value = Number(rawMap[key]);
            if (Number.isInteger(idx) && idx >= 0 && idx < maxIndex && Number.isInteger(value) && value >= 0 && value <= 10) {
                map[idx] = value;
            }
        });
        return map;
    }

    function parseBooleanMap(rawMap, maxIndex) {
        const map = {};
        if (!rawMap || typeof rawMap !== "object") {
            return map;
        }
        Object.keys(rawMap).forEach((key) => {
            const idx = Number(key);
            if (!Number.isInteger(idx) || idx < 0 || idx >= maxIndex) {
                return;
            }
            const rawValue = rawMap[key];
            if (rawValue === true || rawValue === 1 || rawValue === "1" || rawValue === "true") {
                map[idx] = true;
            } else if (rawValue === false || rawValue === 0 || rawValue === "0" || rawValue === "false") {
                map[idx] = false;
            }
        });
        return map;
    }

    function saveQuizProgress() {
        if (!quizState.attemptId || !quizState.total) {
            clearQuizProgress();
            return;
        }
        const payload = {
            attemptId: quizState.attemptId,
            total: quizState.total,
            subjectKey: quizState.subjectKey,
            subjectLabel: quizState.subjectLabel,
            modeKey: quizState.modeKey,
            modeLabel: quizState.modeLabel,
            currentIndex: quizState.currentIndex,
            answers: quizState.answers,
            revealed: quizState.revealed,
            correctIndexMap: quizState.correctIndexMap,
            savedAt: Date.now()
        };
        try {
            localStorage.setItem(QUIZ_PROGRESS_KEY, JSON.stringify(payload));
        } catch (_error) {}
    }

    function resetQuizState() {
        quizState.attemptId = "";
        quizState.total = 0;
        quizState.subjectLabel = "";
        quizState.modeLabel = "";
        quizState.subjectKey = "";
        quizState.modeKey = "seq";
        quizState.currentIndex = 0;
        quizState.questionCache = {};
        quizState.answers = {};
        quizState.revealed = {};
        quizState.correctIndexMap = {};
        quizState.answering = {};
    }

    function applyEntitlementsToHome(entitlements) {
        currentEntitlements = new Set(normalizeEntitlements(entitlements));

        const cards = document.querySelectorAll(".subject-card[data-subject-key]");
        let visibleCount = 0;
        cards.forEach((card) => {
            const key = String(card.getAttribute("data-subject-key") || "").trim();
            const visible = !!key && currentEntitlements.has(key);
            card.classList.toggle("hidden", !visible);
            if (visible) {
                visibleCount += 1;
            }
        });

        if (noAccessHint) {
            noAccessHint.classList.toggle("hidden", visibleCount > 0);
        }
    }

    function updateSubjectCardTotals(catalogItems) {
        if (!Array.isArray(catalogItems)) {
            return;
        }
        const map = new Map(catalogItems.map((item) => [String(item.key || ""), item]));
        const cards = document.querySelectorAll(".subject-card[data-subject-key]");
        cards.forEach((card) => {
            const key = String(card.getAttribute("data-subject-key") || "").trim();
            const h3 = card.querySelector("h3");
            const item = map.get(key);
            if (!h3 || !item) {
                return;
            }
            const label = String(item.label || subjectLabelFromKey(key));
            const total = Number(item.total || 0);
            h3.textContent = `${label}（${total}题）`;
        });
    }

    async function refreshAuthByCheck() {
        const authState = readAuthState();
        if (!authState) {
            return null;
        }
        const startAt = performance.now();
        const response = await fetch("/api/activate/check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                code: authState.code,
                deviceId: authState.deviceId
            })
        });
        recordApiLatency(performance.now() - startAt);
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
            return null;
        }

        const nextState = {
            code: authState.code,
            deviceId: authState.deviceId,
            entitlements: normalizeEntitlements(result.entitlements),
            quizToken: String(result.quizToken || "").trim(),
            quizTokenExpiresAt: String(result.quizTokenExpiresAt || "").trim()
        };
        saveAuthState(nextState);
        applyEntitlementsToHome(nextState.entitlements);
        return nextState;
    }

    async function fetchJsonWithQuizAuth(url, options, allowRetry) {
        let authState = readAuthState();
        if (!authState) {
            throw new Error("登录状态已失效，请重新输入激活码");
        }

        if (!authState.quizToken) {
            authState = await refreshAuthByCheck();
            if (!authState || !authState.quizToken) {
                throw new Error("登录状态已失效，请重新输入激活码");
            }
        }

        const requestOptions = Object.assign({}, options || {});
        const baseHeaders = Object.assign({}, requestOptions.headers || {});
        baseHeaders.Authorization = `Bearer ${authState.quizToken}`;
        requestOptions.headers = baseHeaders;

        let startAt = performance.now();
        let response = await fetch(url, requestOptions);
        recordApiLatency(performance.now() - startAt);
        let result = await response.json().catch(() => ({}));

        if (response.status === 401 && allowRetry !== false) {
            const refreshed = await refreshAuthByCheck();
            if (refreshed && refreshed.quizToken) {
                requestOptions.headers = Object.assign({}, baseHeaders, {
                    Authorization: `Bearer ${refreshed.quizToken}`
                });
                startAt = performance.now();
                response = await fetch(url, requestOptions);
                recordApiLatency(performance.now() - startAt);
                result = await response.json().catch(() => ({}));
            }
        }

        if (!response.ok || !result.ok) {
            throw new Error(result.message || "请求失败");
        }
        return result;
    }

    async function loadCatalog() {
        try {
            const result = await fetchJsonWithQuizAuth("/api/quiz/catalog", { method: "GET" }, true);
            updateSubjectCardTotals(result.items || []);
        } catch (_error) {}
    }

    async function verifyRememberedLogin() {
        const authState = readAuthState();
        if (!authState) {
            return false;
        }

        const currentDeviceId = getOrCreateDeviceId();
        if (authState.deviceId !== currentDeviceId) {
            clearAuthState();
            clearQuizProgress();
            return false;
        }

        const refreshed = await refreshAuthByCheck();
        if (!refreshed) {
            clearAuthState();
            clearQuizProgress();
            return false;
        }

        await loadCatalog();
        return true;
    }

    function updateQuizHeader() {
        if (quizSubjectDisplay) {
            quizSubjectDisplay.textContent = quizState.subjectLabel || subjectLabelFromKey(quizState.subjectKey);
        }
        if (quizModeDisplay) {
            quizModeDisplay.textContent = quizState.modeLabel || modeLabelFromKey(quizState.modeKey);
        }
    }

    function getAnsweredCount() {
        let count = 0;
        Object.keys(quizState.answers).forEach((key) => {
            const idx = Number(key);
            if (Number.isInteger(idx) && idx >= 0 && idx < quizState.total) {
                count += 1;
            }
        });
        return count;
    }

    function hasQuizProgress() {
        return !!quizState.attemptId && quizState.total > 0 && (quizState.currentIndex > 0 || getAnsweredCount() > 0);
    }

    function closeQuizMenu() {
        if (quizMenuPanel) {
            quizMenuPanel.classList.add("hidden");
        }
        if (quizMenuBtn) {
            quizMenuBtn.setAttribute("aria-expanded", "false");
        }
    }

    function openQuizMenu() {
        if (!quizMenuPanel) {
            return;
        }
        quizMenuPanel.classList.remove("hidden");
        if (quizMenuBtn) {
            quizMenuBtn.setAttribute("aria-expanded", "true");
        }
    }

    function toggleQuizMenu() {
        if (!quizMenuPanel) {
            return;
        }
        if (quizMenuPanel.classList.contains("hidden")) {
            openQuizMenu();
        } else {
            closeQuizMenu();
        }
    }
    function closeResetModal() {
        if (confirmResetModal) {
            confirmResetModal.classList.add("hidden");
        }
    }

    function openResetModal() {
        if (confirmResetModal) {
            confirmResetModal.classList.remove("hidden");
        }
    }

    function closeImagePreview() {
        if (imagePreviewModal) {
            imagePreviewModal.classList.add("hidden");
        }
        if (imagePreviewImg) {
            imagePreviewImg.removeAttribute("src");
        }
    }

    function openImagePreview(src, altText) {
        if (!imagePreviewModal || !imagePreviewImg || !src) {
            return;
        }
        imagePreviewImg.src = src;
        imagePreviewImg.alt = altText || "题目配图大图";
        imagePreviewModal.classList.remove("hidden");
    }

    function renderQuestionImage(question) {
        if (!questionMediaWrap || !questionImage || !questionImageBtn) {
            return;
        }
        const src = String((question && question.image) || "").trim();
        if (!src) {
            questionMediaWrap.classList.add("hidden");
            questionImage.removeAttribute("src");
            return;
        }
        questionImage.src = src;
        questionImage.alt = `题目配图 ${quizState.currentIndex + 1}`;
        questionMediaWrap.classList.remove("hidden");
    }

    function updateRestartAvailability() {
        if (menuRestartBtn) {
            menuRestartBtn.disabled = !hasQuizProgress();
        }
    }

    function markOptionSurface(surface, idx, selected, revealed, correctIndex) {
        if (!surface) {
            return;
        }
        surface.classList.remove("is-correct", "is-wrong");
        if (!revealed) {
            return;
        }
        if (idx === correctIndex) {
            surface.classList.add("is-correct");
            return;
        }
        if (selected === idx && idx !== correctIndex) {
            surface.classList.add("is-wrong");
        }
    }

    function renderQuestionNav() {
        if (!questionNavBar) {
            return;
        }
        questionNavBar.innerHTML = "";

        for (let idx = 0; idx < quizState.total; idx += 1) {
            const btn = document.createElement("button");
            btn.className = "qnav-item";
            btn.type = "button";
            btn.textContent = String(idx + 1);
            if (idx === quizState.currentIndex) {
                btn.classList.add("active");
            }

            const answered = quizState.answers[idx] !== undefined;
            const revealed = !!quizState.revealed[idx];
            const correctIndex = Number(quizState.correctIndexMap[idx]);
            if (answered && revealed && Number.isInteger(correctIndex) && correctIndex >= 0) {
                if (quizState.answers[idx] === correctIndex) {
                    btn.classList.add("answered");
                } else {
                    btn.classList.add("wrong");
                }
            }

            btn.addEventListener("click", () => {
                quizState.currentIndex = idx;
                saveQuizProgress();
                void renderQuestion(true);
            });

            questionNavBar.appendChild(btn);
        }

        const activeEl = questionNavBar.querySelector(".qnav-item.active");
        if (activeEl) {
            activeEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
        }
    }

    async function ensureQuestionLoaded(index) {
        if (!quizState.attemptId || index < 0 || index >= quizState.total) {
            return null;
        }
        if (quizState.questionCache[index]) {
            return quizState.questionCache[index];
        }

        const params = new URLSearchParams({
            attemptId: quizState.attemptId,
            index: String(index)
        });

        const result = await fetchJsonWithQuizAuth(`/api/quiz/question?${params.toString()}`, { method: "GET" }, true);
        quizState.questionCache[index] = result.question || null;
        const correctIndex = Number(quizState.questionCache[index] && quizState.questionCache[index].correctIndex);
        if (Number.isInteger(correctIndex) && correctIndex >= 0) {
            quizState.correctIndexMap[index] = correctIndex;
        }
        return quizState.questionCache[index];
    }

    function renderLoadingQuestion() {
        if (questionBadge) {
            questionBadge.textContent = `Question ${Math.max(1, quizState.currentIndex + 1)} / ${quizState.total || 1}`;
        }
        if (questionTitle) {
            questionTitle.textContent = "正在加载题目...";
        }
        if (questionMediaWrap) {
            questionMediaWrap.classList.add("hidden");
        }
        if (optionsGroup) {
            optionsGroup.innerHTML = "";
        }
        renderQuestionNav();
        updateRestartAvailability();
    }

    async function renderQuestion(scrollTop) {
        if (!quizState.attemptId || !quizState.total) {
            renderLoadingQuestion();
            return;
        }

        const currentIndex = clamp(quizState.currentIndex, 0, quizState.total - 1);
        quizState.currentIndex = currentIndex;
        renderLoadingQuestion();

        let current = quizState.questionCache[currentIndex];
        if (!current) {
            try {
                current = await ensureQuestionLoaded(currentIndex);
            } catch (error) {
                questionTitle.textContent = error.message || "题目加载失败，请稍后重试";
                return;
            }
        }

        if (!current) {
            questionTitle.textContent = "题目加载失败，请稍后重试";
            return;
        }

        if (questionBadge) {
            questionBadge.textContent = `Question ${currentIndex + 1} / ${quizState.total}`;
        }
        questionTitle.innerHTML = String(current.content || "");
        renderQuestionImage(current);

        const selected = quizState.answers[currentIndex];
        const revealed = !!quizState.revealed[currentIndex];
        const correctIndex = Number(quizState.correctIndexMap[currentIndex]);
        const answering = !!quizState.answering[currentIndex];
        optionsGroup.innerHTML = "";

        (Array.isArray(current.options) ? current.options : []).forEach((opt, idx) => {
            const label = document.createElement("label");
            label.className = "apple-option";

            const input = document.createElement("input");
            input.type = "radio";
            input.name = "currentQ";
            input.value = String(idx);
            input.checked = selected === idx;
            input.disabled = revealed || answering;
            input.addEventListener("change", () => {
                void submitCurrentAnswer(idx);
            });

            const surface = document.createElement("div");
            surface.className = "option-surface";
            markOptionSurface(
                surface,
                idx,
                selected,
                revealed,
                Number.isInteger(correctIndex) ? correctIndex : -1
            );

            const letter = document.createElement("span");
            letter.className = "opt-letter";
            letter.textContent = String.fromCharCode(65 + idx);

            const text = document.createElement("span");
            text.className = "opt-text";
            text.innerHTML = String(opt || "");

            surface.appendChild(letter);
            surface.appendChild(text);
            label.appendChild(input);
            label.appendChild(surface);
            optionsGroup.appendChild(label);
        });

        renderQuestionNav();
        updateRestartAvailability();
        typesetMath();
        const nextIndex = currentIndex + 1;
        if (nextIndex < quizState.total && !quizState.questionCache[nextIndex]) {
            ensureQuestionLoaded(nextIndex).catch(() => {});
        }
        if (scrollTop) {
            scrollToQuestionTop(true);
        }
    }

    function refreshCurrentAnswerUi() {
        if (!optionsGroup) {
            return;
        }
        const index = quizState.currentIndex;
        const selected = quizState.answers[index];
        const revealed = !!quizState.revealed[index];
        const correctIndex = Number(quizState.correctIndexMap[index]);
        const answering = !!quizState.answering[index];
        const labels = optionsGroup.querySelectorAll(".apple-option");
        labels.forEach((label, idx) => {
            const input = label.querySelector("input");
            const surface = label.querySelector(".option-surface");
            if (input) {
                input.checked = selected === idx;
                input.disabled = revealed || answering;
            }
            if (surface) {
                markOptionSurface(
                    surface,
                    idx,
                    selected,
                    revealed,
                    Number.isInteger(correctIndex) ? correctIndex : -1
                );
            }
        });
        renderQuestionNav();
        updateRestartAvailability();
    }
    async function submitCurrentAnswer(choice) {
        if (!quizState.attemptId || !quizState.total) {
            return;
        }
        const index = quizState.currentIndex;
        if (quizState.revealed[index] || quizState.answering[index]) {
            return;
        }

        const current = quizState.questionCache[index];
        const localCorrectIndex = Number(
            quizState.correctIndexMap[index] !== undefined
                ? quizState.correctIndexMap[index]
                : current && current.correctIndex
        );

        quizState.answers[index] = choice;
        if (Number.isInteger(localCorrectIndex) && localCorrectIndex >= 0) {
            quizState.correctIndexMap[index] = localCorrectIndex;
            quizState.revealed[index] = true;
            quizState.answering[index] = false;
            saveQuizProgress();
            refreshCurrentAnswerUi();
            return;
        }

        quizState.answering[index] = true;
        saveQuizProgress();
        refreshCurrentAnswerUi();

        try {
            const result = await fetchJsonWithQuizAuth("/api/quiz/answer", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    attemptId: quizState.attemptId,
                    index,
                    choice
                })
            }, true);

            quizState.correctIndexMap[index] = Number(result.correctIndex);
            quizState.revealed[index] = true;
            quizState.answering[index] = false;
            saveQuizProgress();
            refreshCurrentAnswerUi();
        } catch (error) {
            quizState.answering[index] = false;
            delete quizState.answers[index];
            saveQuizProgress();
            refreshCurrentAnswerUi();
            window.alert(error.message || "判题失败，请稍后重试");
        }
    }

    async function createAttempt(subjectKey, modeKey) {
        const result = await fetchJsonWithQuizAuth("/api/quiz/start", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subjectKey, modeKey })
        }, true);

        resetQuizState();
        quizState.attemptId = String(result.attemptId || "");
        quizState.total = Number(result.total || 0);
        quizState.subjectKey = subjectKey;
        quizState.subjectLabel = String(result.subjectLabel || subjectLabelFromKey(subjectKey));
        quizState.modeKey = modeKey;
        quizState.modeLabel = modeLabelFromKey(modeKey);
        quizState.currentIndex = 0;

        if (!quizState.attemptId || !quizState.total) {
            throw new Error("该科目暂时无题目数据");
        }
    }
    async function restoreQuizProgress(expectedSubjectKey, expectedModeKey) {
        let raw = null;
        try {
            raw = localStorage.getItem(QUIZ_PROGRESS_KEY);
        } catch (_error) {
            return false;
        }
        if (!raw) {
            return false;
        }

        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (_error) {
            clearQuizProgress();
            return false;
        }

        const attemptId = String(parsed.attemptId || "").trim();
        const total = Number(parsed.total || 0);
        const subjectKey = String(parsed.subjectKey || "");
        const modeKey = String(parsed.modeKey || "seq");

        if (!attemptId || !Number.isInteger(total) || total <= 0) {
            clearQuizProgress();
            return false;
        }
        if (expectedSubjectKey && subjectKey !== expectedSubjectKey) {
            return false;
        }
        if (expectedModeKey && modeKey !== expectedModeKey) {
            return false;
        }

        resetQuizState();
        quizState.attemptId = attemptId;
        quizState.total = total;
        quizState.subjectKey = subjectKey;
        quizState.subjectLabel = String(parsed.subjectLabel || subjectLabelFromKey(subjectKey));
        quizState.modeKey = modeKey;
        quizState.modeLabel = String(parsed.modeLabel || modeLabelFromKey(modeKey));
        quizState.currentIndex = clamp(Number(parsed.currentIndex || 0), 0, total - 1);
        quizState.answers = parseAnswerMap(parsed.answers, total);
        quizState.revealed = parseBooleanMap(parsed.revealed, total);
        quizState.correctIndexMap = parseAnswerMap(parsed.correctIndexMap, total);

        Object.keys(quizState.answers).forEach((key) => {
            if (quizState.revealed[key] === undefined) {
                quizState.revealed[key] = true;
            }
        });

        try {
            await ensureQuestionLoaded(quizState.currentIndex);
        } catch (_error) {
            clearQuizProgress();
            resetQuizState();
            return false;
        }

        updateQuizHeader();
        navigateTo("quiz");
        closeQuizMenu();
        await renderQuestion(true);
        return true;
    }

    async function goNextQuestion() {
        if (!quizState.attemptId || !quizState.total) {
            return;
        }

        const currentAnswer = quizState.answers[quizState.currentIndex];
        if (currentAnswer !== undefined && !quizState.revealed[quizState.currentIndex]) {
            window.alert("正在判题，请稍候");
            return;
        }

        if (quizState.currentIndex < quizState.total - 1) {
            quizState.currentIndex += 1;
            saveQuizProgress();
            await renderQuestion(true);
            return;
        }

        let answered = 0;
        let correct = 0;
        for (let idx = 0; idx < quizState.total; idx += 1) {
            if (quizState.answers[idx] === undefined) {
                continue;
            }
            answered += 1;
            const correctIndex = Number(quizState.correctIndexMap[idx]);
            if (Number.isInteger(correctIndex) && correctIndex >= 0 && quizState.answers[idx] === correctIndex) {
                correct += 1;
            }
        }

        const percent = answered ? Math.round((correct / answered) * 100) : 0;
        window.alert(`已完成本轮练习\n答题：${answered}/${quizState.total}\n正确：${correct}\n正确率：${percent}%`);
        clearQuizProgress();
        closeQuizMenu();
        closeResetModal();
        closeImagePreview();
        resetQuizState();
        navigateTo("home");
    }

    async function startQuiz(subjectInput, modeInput) {
        const subjectKey = subjectKeyFromInput(subjectInput);
        if (!subjectKey) {
            window.alert("科目参数无效");
            return;
        }
        if (!hasSubjectAccess(subjectKey)) {
            window.alert("当前激活码未开通该科目");
            return;
        }

        const modeKey = modeKeyFromInput(modeInput);
        if (await restoreQuizProgress(subjectKey, modeKey)) {
            return;
        }

        try {
            await createAttempt(subjectKey, modeKey);
            await ensureQuestionLoaded(0);
            updateQuizHeader();
            navigateTo("quiz");
            saveQuizProgress();
            closeQuizMenu();
            await renderQuestion(true);
        } catch (error) {
            window.alert(error.message || "进入题库失败，请稍后重试");
        }
    }

    async function performRestartQuiz() {
        if (!quizState.subjectKey) {
            return;
        }
        const subjectKey = quizState.subjectKey;
        const modeKey = quizState.modeKey;
        clearQuizProgress();
        closeQuizMenu();
        closeResetModal();
        try {
            await createAttempt(subjectKey, modeKey);
            await ensureQuestionLoaded(0);
            updateQuizHeader();
            saveQuizProgress();
            await renderQuestion(true);
        } catch (error) {
            window.alert(error.message || "重新开始失败，请稍后重试");
        }
    }

    function restartQuiz() {
        if (!hasQuizProgress()) {
            return;
        }
        closeQuizMenu();
        openResetModal();
    }

    function exitQuiz() {
        saveQuizProgress();
        closeQuizMenu();
        closeResetModal();
        closeImagePreview();
        navigateTo("home");
    }

    async function enterPostLogin() {
        setError("");
        navigateTo("home");
        await loadCatalog();
    }

    if (activationInput) {
        activationInput.addEventListener("input", () => setError(""));
    }

    if (loginForm) {
        loginForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            const code = normalizeCode(activationInput ? activationInput.value : "");
            if (!code) {
                setError("激活码不能为空");
                return;
            }

            const submitBtn = loginForm.querySelector("button[type='submit']");
            if (submitBtn) {
                submitBtn.disabled = true;
            }

            try {
                const deviceId = getOrCreateDeviceId();
                const response = await fetch("/api/activate", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ code, deviceId })
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok || !result.ok) {
                    setError(result.message || "激活码无效或已失效");
                    loginForm.style.transform = "translateX(-8px)";
                    setTimeout(() => { loginForm.style.transform = "translateX(8px)"; }, 60);
                    setTimeout(() => { loginForm.style.transform = "translateX(0)"; }, 120);
                    return;
                }

                const entitlements = normalizeEntitlements(result.entitlements);
                applyEntitlementsToHome(entitlements);
                saveAuthState({
                    code,
                    deviceId,
                    entitlements,
                    quizToken: String(result.quizToken || "").trim(),
                    quizTokenExpiresAt: String(result.quizTokenExpiresAt || "").trim()
                });
                await enterPostLogin();
            } catch (_error) {
                setError("连接失败，请先启动后台服务");
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                }
            }
        });
    }

    if (logoutBtn) {
        logoutBtn.addEventListener("click", () => {
            clearAuthState();
            clearQuizProgress();
            resetQuizState();
            if (activationInput) {
                activationInput.value = "";
            }
            setError("");
            navigateTo("login");
        });
    }

    if (nextQuestionBtn) {
        nextQuestionBtn.addEventListener("click", () => {
            void goNextQuestion();
        });
    }
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener("click", exitQuiz);
    }
    if (quizMenuBtn) {
        quizMenuBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            toggleQuizMenu();
        });
    }
    if (menuSmoothModeBtn) {
        menuSmoothModeBtn.addEventListener("click", () => {
            if (uiPerfState.preference === "auto") {
                uiPerfState.preference = "lite";
            } else if (uiPerfState.preference === "lite") {
                uiPerfState.preference = "full";
            } else {
                uiPerfState.preference = "auto";
            }
            saveUiPerfPreference(uiPerfState.preference);
            evaluateAdaptiveUi("manual-switch");
        });
    }
    if (menuRestartBtn) {
        menuRestartBtn.addEventListener("click", restartQuiz);
    }
    if (cancelResetBtn) {
        cancelResetBtn.addEventListener("click", closeResetModal);
    }
    if (confirmResetBtn) {
        confirmResetBtn.addEventListener("click", () => {
            void performRestartQuiz();
        });
    }
    if (questionImage) {
        questionImage.addEventListener("error", () => {
            if (questionMediaWrap) {
                questionMediaWrap.classList.add("hidden");
            }
        });
    }
    if (questionImageBtn) {
        questionImageBtn.addEventListener("click", () => {
            const src = questionImage ? (questionImage.getAttribute("src") || "") : "";
            if (!src) {
                return;
            }
            openImagePreview(src, questionImage.alt || "题目配图大图");
        });
    }
    if (closeImagePreviewBtn) {
        closeImagePreviewBtn.addEventListener("click", closeImagePreview);
    }

    document.addEventListener("click", (event) => {
        if (!quizMenuPanel || quizMenuPanel.classList.contains("hidden")) {
            return;
        }
        const target = event.target;
        if (target instanceof Node && (quizMenuPanel.contains(target) || (quizMenuBtn && quizMenuBtn.contains(target)))) {
            return;
        }
        closeQuizMenu();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeQuizMenu();
            closeResetModal();
            closeImagePreview();
        }
    });

    if (confirmResetModal) {
        confirmResetModal.addEventListener("click", (event) => {
            if (event.target === confirmResetModal) {
                closeResetModal();
            }
        });
    }
    if (imagePreviewModal) {
        imagePreviewModal.addEventListener("click", (event) => {
            if (event.target === imagePreviewModal) {
                closeImagePreview();
            }
        });
    }

    window.addEventListener("beforeunload", () => {
        if (quizState.attemptId && quizState.total) {
            saveQuizProgress();
        }
    });

    updateAppHeightVar();
    window.addEventListener("resize", updateAppHeightVar);
    window.addEventListener("orientationchange", () => {
        setTimeout(updateAppHeightVar, 250);
    });
    initAdaptiveUiMode();
    updateRestartAvailability();
    closeQuizMenu();
    closeResetModal();

    verifyRememberedLogin().then((ok) => {
        if (ok) {
            void enterPostLogin();
            return;
        }
        navigateTo("login");
    });

    window.startQuiz = (subjectInput, modeInput) => {
        void startQuiz(subjectInput, modeInput);
    };
    window.restartQuiz = restartQuiz;
    window.exitQuiz = exitQuiz;
});

