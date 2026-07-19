(function() {
    const tokenKey = "admin_token_v1";
    const ENTITLEMENT_LABELS = Object.freeze({
        physics_up: "大学物理（上）",
        physics_down: "大学物理（下）",
        english: "大学英语"
    });
    let token = localStorage.getItem(tokenKey) || "";
    let allItems = [];
    let lastGenerated = [];

    const els = {
        loginPanel: document.getElementById("loginPanel"),
        adminPanel: document.getElementById("adminPanel"),
        masterCodeInput: document.getElementById("masterCodeInput"),
        loginBtn: document.getElementById("loginBtn"),
        loginMsg: document.getElementById("loginMsg"),
        refreshBtn: document.getElementById("refreshBtn"),
        logoutAdminBtn: document.getElementById("logoutAdminBtn"),
        countInput: document.getElementById("countInput"),
        prefixInput: document.getElementById("prefixInput"),
        maxUsesInput: document.getElementById("maxUsesInput"),
        expiresAtInput: document.getElementById("expiresAtInput"),
        noteInput: document.getElementById("noteInput"),
        entitlementChecks: Array.from(document.querySelectorAll('input[name="entitlement"]')),
        generateBtn: document.getElementById("generateBtn"),
        generateMsg: document.getElementById("generateMsg"),
        generatedBox: document.getElementById("generatedBox"),
        generatedList: document.getElementById("generatedList"),
        copyAllBtn: document.getElementById("copyAllBtn"),
        searchInput: document.getElementById("searchInput"),
        statusFilter: document.getElementById("statusFilter"),
        codeTableBody: document.getElementById("codeTableBody"),
        activeCount: document.getElementById("activeCount"),
        revokedCount: document.getElementById("revokedCount"),
        usedCount: document.getElementById("usedCount"),
        deviceDialog: document.getElementById("deviceDialog"),
        closeDeviceDialogBtn: document.getElementById("closeDeviceDialogBtn"),
        deviceDialogTitle: document.getElementById("deviceDialogTitle"),
        deviceDialogEmpty: document.getElementById("deviceDialogEmpty"),
        deviceList: document.getElementById("deviceList")
    };

    function escapeHtml(raw) {
        return String(raw || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function fmtDate(value) {
        if (!value) {
            return "永不过期";
        }
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return escapeHtml(value);
        }
        return date.toLocaleString();
    }

    function setMessage(el, message, isSuccess) {
        if (!el) {
            return;
        }
        el.textContent = message || "";
        el.classList.toggle("success", !!isSuccess);
    }

    function normalizeEntitlements(rawList) {
        if (!Array.isArray(rawList)) {
            return [];
        }
        const seen = new Set();
        const list = [];
        rawList.forEach((item) => {
            const key = String(item || "").trim().toLowerCase();
            if (!ENTITLEMENT_LABELS[key] || seen.has(key)) {
                return;
            }
            seen.add(key);
            list.push(key);
        });
        return list;
    }

    function renderEntitlementTags(rawList) {
        const keys = normalizeEntitlements(rawList);
        if (!keys.length) {
            return '<span class="perm-tag">未配置</span>';
        }
        return keys.map((key) => `<span class="perm-tag">${escapeHtml(ENTITLEMENT_LABELS[key])}</span>`).join("");
    }
    async function api(path, options) {
        const headers = Object.assign({ "Content-Type": "application/json" }, (options && options.headers) || {});
        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }
        const response = await fetch(path, Object.assign({}, options || {}, { headers: headers }));
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(body.message || "请求失败");
            error.status = response.status;
            throw error;
        }
        return body;
    }

    function showLogin() {
        els.loginPanel.classList.remove("hidden");
        els.adminPanel.classList.add("hidden");
    }

    function showAdmin() {
        els.loginPanel.classList.add("hidden");
        els.adminPanel.classList.remove("hidden");
    }

    function closeDeviceDialog() {
        if (!els.deviceDialog) {
            return;
        }
        els.deviceDialog.classList.add("hidden");
        if (els.deviceList) {
            els.deviceList.innerHTML = "";
        }
    }

    function logoutAdmin() {
        token = "";
        localStorage.removeItem(tokenKey);
        allItems = [];
        lastGenerated = [];
        showGenerated([]);
        closeDeviceDialog();
        renderTable();
        showLogin();
        setMessage(els.loginMsg, "");
        setMessage(els.generateMsg, "");
    }

    function getFilteredItems() {
        const q = (els.searchInput.value || "").trim().toLowerCase();
        const status = els.statusFilter.value || "all";
        return allItems.filter((item) => {
            if (status !== "all" && item.status !== status) {
                return false;
            }
            if (!q) {
                return true;
            }
            const entitlementText = normalizeEntitlements(item.entitlements)
                .map((key) => ENTITLEMENT_LABELS[key])
                .join(" ");
            const source = `${item.codeMask || ""} ${item.note || ""} ${entitlementText}`.toLowerCase();
            return source.includes(q);
        });
    }

    function renderStats() {
        let active = 0;
        let revoked = 0;
        let used = 0;
        allItems.forEach((item) => {
            if (item.status === "active") {
                active += 1;
            } else if (item.status === "revoked") {
                revoked += 1;
            }
            used += Number(item.usesCount || 0);
        });
        els.activeCount.textContent = String(active);
        els.revokedCount.textContent = String(revoked);
        els.usedCount.textContent = String(used);
    }

    function renderDeviceDialog(codeMask, devices) {
        if (!els.deviceDialog || !els.deviceDialogTitle || !els.deviceDialogEmpty || !els.deviceList) {
            return;
        }

        const list = Array.isArray(devices) ? devices : [];
        els.deviceDialogTitle.textContent = `绑定设备 - ${codeMask || ""}`;
        els.deviceDialogEmpty.classList.toggle("hidden", list.length > 0);

        els.deviceList.innerHTML = list.map((item) => {
            const indexText = Number(item.index || 0);
            const idText = escapeHtml(item.deviceIdMasked || item.deviceId || "-");
            const uaText = item.userAgent ? escapeHtml(item.userAgent) : "-";
            return `
                <li class="device-item">
                    <p class="device-item-title">设备 ${indexText} · ${idText}</p>
                    <div class="device-item-meta">首次绑定: ${fmtDate(item.firstSeenAt)}\n最近登录: ${fmtDate(item.lastSeenAt)}\nUA: ${uaText}</div>
                </li>
            `;
        }).join("");

        els.deviceDialog.classList.remove("hidden");
    }

    async function openDeviceDialog(id, codeMask) {
        if (!id) {
            return;
        }
        try {
            const result = await api(`/api/admin/codes/${id}/devices`, { method: "GET" });
            renderDeviceDialog(codeMask || result.codeMask || "", result.devices || []);
        } catch (error) {
            setMessage(els.generateMsg, error.message || "加载设备失败", false);
        }
    }

    function renderTable() {
        const items = getFilteredItems();
        if (!items.length) {
            els.codeTableBody.innerHTML = '<tr><td colspan="8" class="empty-row">暂无匹配激活码</td></tr>';
            return;
        }

        els.codeTableBody.innerHTML = items.map((item) => {
            const statusClass = item.status === "active" ? "active" : "revoked";
            const statusText = item.status === "active" ? "可用" : "已作废";
            const noteText = item.note ? escapeHtml(item.note) : "-";
            const usesCount = Number(item.usesCount || 0);
            const maxUses = Number(item.maxUses || 0);
            const boundDevicesCount = Number(item.boundDevicesCount || 0);
            const maxDevices = Number(item.maxDevices || 3);
            const entitlementHtml = renderEntitlementTags(item.entitlements);

            return `
                <tr>
                    <td><span class="inline-code">${escapeHtml(item.codeMask)}</span></td>
                    <td><span class="status ${statusClass}">${statusText}</span></td>
                    <td>${usesCount}/${maxUses}</td>
                    <td>${boundDevicesCount}/${maxDevices}</td>
                    <td>${escapeHtml(fmtDate(item.expiresAt))}</td>
                    <td><div class="perm-tags">${entitlementHtml}</div></td>
                    <td>${noteText}</td>
                    <td>
                        <div class="table-actions">
                            <button class="btn btn-ghost btn-sm devices-btn" data-id="${escapeHtml(item.id)}" data-mask="${escapeHtml(item.codeMask)}">设备</button>
                            <button class="btn btn-ghost btn-sm revoke-btn" data-id="${escapeHtml(item.id)}" ${item.status !== "active" ? "disabled" : ""}>作废</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join("");

        Array.from(document.querySelectorAll(".devices-btn")).forEach((btn) => {
            btn.addEventListener("click", async () => {
                const id = btn.getAttribute("data-id");
                const codeMask = btn.getAttribute("data-mask") || "";
                await openDeviceDialog(id, codeMask);
            });
        });

        Array.from(document.querySelectorAll(".revoke-btn")).forEach((btn) => {
            btn.addEventListener("click", async () => {
                const id = btn.getAttribute("data-id");
                if (!id) {
                    return;
                }
                if (!window.confirm("确认作废这个激活码？")) {
                    return;
                }
                try {
                    await api(`/api/admin/codes/${id}/revoke`, { method: "POST" });
                    setMessage(els.generateMsg, "已作废激活码", true);
                    await loadCodes();
                } catch (error) {
                    setMessage(els.generateMsg, error.message || "作废失败", false);
                }
            });
        });
    }

    function showGenerated(list) {
        lastGenerated = Array.isArray(list) ? list : [];
        if (!lastGenerated.length) {
            els.generatedBox.classList.add("hidden");
            els.generatedList.innerHTML = "";
            return;
        }

        els.generatedBox.classList.remove("hidden");
        els.generatedList.innerHTML = lastGenerated.map((item) => {
            const extra = [];
            if (item.maxUses) {
                extra.push(`次数 ${Number(item.maxUses)}`);
            }
            if (item.maxDevices) {
                extra.push(`设备 ${Number(item.maxDevices)}`);
            }
            if (item.expiresAt) {
                extra.push(`过期 ${fmtDate(item.expiresAt)}`);
            }
            const entitlementText = normalizeEntitlements(item.entitlements)
                .map((key) => ENTITLEMENT_LABELS[key])
                .join("、");
            if (entitlementText) {
                extra.push(`科目 ${entitlementText}`);
            }
            const extraText = extra.length ? `（${escapeHtml(extra.join("，"))}）` : "";
            return `<li><span class="inline-code">${escapeHtml(item.code)}</span>${extraText}</li>`;
        }).join("");
    }

    async function loadCodes() {
        try {
            const result = await api("/api/admin/codes", { method: "GET" });
            allItems = Array.isArray(result.items) ? result.items : [];
            renderStats();
            renderTable();
        } catch (error) {
            if (error.status === 401) {
                logoutAdmin();
                return;
            }
            setMessage(els.generateMsg, error.message || "加载失败", false);
        }
    }

    async function loginAdmin() {
        const masterCode = (els.masterCodeInput.value || "").trim();
        if (!masterCode) {
            setMessage(els.loginMsg, "请输入后台主激活码", false);
            return;
        }

        els.loginBtn.disabled = true;
        setMessage(els.loginMsg, "");
        try {
            const result = await api("/api/admin/login", {
                method: "POST",
                body: JSON.stringify({ masterCode: masterCode })
            });
            token = result.token || "";
            localStorage.setItem(tokenKey, token);
            els.masterCodeInput.value = "";
            showAdmin();
            await loadCodes();
        } catch (error) {
            setMessage(els.loginMsg, error.message || "登录失败", false);
        } finally {
            els.loginBtn.disabled = false;
        }
    }

    async function generateCodes() {
        const count = Number(els.countInput.value || 1);
        const prefix = (els.prefixInput.value || "QC").trim();
        const maxUses = Number(els.maxUsesInput.value || 9999);
        const expiresAt = (els.expiresAtInput.value || "").trim();
        const note = (els.noteInput.value || "").trim();
        const entitlements = els.entitlementChecks
            .filter((input) => input.checked)
            .map((input) => input.value);

        if (!entitlements.length) {
            setMessage(els.generateMsg, "请至少勾选一个可见科目", false);
            return;
        }

        els.generateBtn.disabled = true;
        setMessage(els.generateMsg, "");
        try {
            const result = await api("/api/admin/codes", {
                method: "POST",
                body: JSON.stringify({
                    count: count,
                    prefix: prefix,
                    maxUses: maxUses,
                    expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
                    note: note,
                    entitlements: entitlements
                })
            });
            const created = Array.isArray(result.created) ? result.created : [];
            showGenerated(created);
            setMessage(els.generateMsg, `成功生成 ${created.length} 个激活码`, true);
            await loadCodes();
        } catch (error) {
            setMessage(els.generateMsg, error.message || "生成失败", false);
        } finally {
            els.generateBtn.disabled = false;
        }
    }

    async function copyAllGenerated() {
        if (!lastGenerated.length) {
            setMessage(els.generateMsg, "当前没有可复制的激活码", false);
            return;
        }

        const text = lastGenerated.map((item) => item.code).join("\n");
        try {
            await navigator.clipboard.writeText(text);
            setMessage(els.generateMsg, "已复制到剪贴板", true);
        } catch (_error) {
            setMessage(els.generateMsg, "复制失败，请手动复制", false);
        }
    }

    els.loginBtn.addEventListener("click", loginAdmin);
    els.masterCodeInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            loginAdmin();
        }
    });

    els.refreshBtn.addEventListener("click", loadCodes);
    els.logoutAdminBtn.addEventListener("click", logoutAdmin);
    els.generateBtn.addEventListener("click", generateCodes);
    els.copyAllBtn.addEventListener("click", copyAllGenerated);
    els.searchInput.addEventListener("input", renderTable);
    els.statusFilter.addEventListener("change", renderTable);

    if (els.closeDeviceDialogBtn) {
        els.closeDeviceDialogBtn.addEventListener("click", closeDeviceDialog);
    }
    if (els.deviceDialog) {
        els.deviceDialog.addEventListener("click", (event) => {
            if (event.target === els.deviceDialog) {
                closeDeviceDialog();
            }
        });
    }

    if (token) {
        showAdmin();
        loadCodes().catch(() => {
            logoutAdmin();
        });
    } else {
        showLogin();
    }
})();










