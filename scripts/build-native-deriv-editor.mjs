import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STRATEGIES } from "../lib/quantum/strategy-catalog.mjs";
import { createStrategyBootstrap } from "../lib/quantum/strategy-builder-reference.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "vendor/deriv-trading-bot");
const dist = path.join(source, "dist");
const destination = path.join(root, "public/native-deriv");
const strategyBootstrap = createStrategyBootstrap(STRATEGIES);

const run = (command, args) => {
  const result = spawnSync(command, args, {
    cwd: source,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production", HUSKY: "0" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with status ${result.status}`);
};

const containsFileText = async (directory, pattern) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (await containsFileText(target, pattern)) return true;
    } else if (entry.isFile() && /\.js$/.test(entry.name)) {
      if ((await readFile(target, "utf8")).includes(pattern)) return true;
    }
  }
  return false;
};

try {
  await readFile(path.join(source, "package-lock.json"));
  await readFile(path.join(source, ".git"));
} catch {
  throw new Error("Pinned Deriv Bot source is missing. Initialize vendor/deriv-trading-bot before building.");
}

let rebuild = false;
try {
  await readFile(path.join(dist, "index.html"));
  const jsDirectory = path.join(dist, "static/js");
  const entryName = (await readdir(jsDirectory)).find(name => /^index(?:\.[\w-]+)?\.js$/.test(name));
  if (!entryName) throw new Error("Deriv entry bundle is missing");
  const entry = await readFile(path.join(jsDirectory, entryName), "utf8");
  const hasStartupFallback = entry.includes("TSFX_BLOCKLY_STARTUP_FALLBACK_V2") || await containsFileText(jsDirectory, "TSFX_BLOCKLY_STARTUP_FALLBACK_V2");
  const workspaceSource = await readFile(path.join(source, "src/external/bot-skeleton/scratch/dbot.js"), "utf8");
  const hasFreshWorkspaceReset = workspaceSource.includes("TSFX_FRESH_DERIV_WORKSPACE_V2");
  const builtIndex = await readFile(path.join(destination, "index.html"), "utf8");
  const hasSessionRiskBootstrap = builtIndex.includes("TSFX_SESSION_RISK_BLOCK_V1");
  const hasLiveResultCounters = builtIndex.includes("TSFX_LIVE_RESULT_COUNTERS_V1");
  const hasParentDerivConnection = builtIndex.includes("TSFX_PARENT_DERIV_CONNECTION_V1");
  const hasMemoryOnlyStorage = builtIndex.includes("TSFX_BLOCKLY_MEMORY_ONLY_STORAGE_V1");
  const hasRunButtonStateColors = builtIndex.includes("TSFX_RUN_BUTTON_STATE_COLORS_V1");
  const currencyUtils = await readFile(path.join(source, "src/external/bot-skeleton/scratch/utils/index.js"), "utf8");
  const hasUsdCurrencyPatch = currencyUtils.includes("TSFX_BLOCKLY_USD_CURRENCY_V1");
  const clientStore = await readFile(path.join(source, "src/stores/client-store.ts"), "utf8");
  const hasUsdDefaultCurrency = clientStore.includes("TSFX_BLOCKLY_DEFAULT_CURRENCY_USD_V1");
  const appEntry = await readFile(path.join(source, "src/app/App.tsx"), "utf8");
  const appRoot = await readFile(path.join(source, "src/app/app-root.tsx"), "utf8");
  const hasStaticEditorImports = appEntry.includes("TSFX_STATIC_EDITOR_ENTRY_IMPORTS_V1") && appRoot.includes("TSFX_STATIC_EDITOR_ROOT_IMPORTS_V1");
  // Never ship the vendor's development bundle: it injects React Refresh and
  // HMR clients that cannot run in the isolated production iframe.
  rebuild = entry.includes("reactRefreshEntry") || entry.includes("module.hot") || !hasStartupFallback || !hasFreshWorkspaceReset || !hasSessionRiskBootstrap || !hasLiveResultCounters || !hasParentDerivConnection || !hasMemoryOnlyStorage || !hasRunButtonStateColors || !hasUsdCurrencyPatch || !hasUsdDefaultCurrency || !hasStaticEditorImports;
} catch {
  rebuild = true;
}

const patchVendorStartup = async () => {
  const currencyUtilsPath = path.join(source, "src/external/bot-skeleton/scratch/utils/index.js");
  let currencyUtils = await readFile(currencyUtilsPath, "utf8");
  if (!currencyUtils.includes("TSFX_BLOCKLY_USD_CURRENCY_V1")) {
    const currencySetter = `export const setCurrency = block_instance => {\n    const currency_field = block_instance.getField('CURRENCY_LIST');\n    const { currency } = DBotStore.instance.client;\n    currency_field?.setValue(getCurrencyDisplayCode(currency));\n};`;
    const usdCurrencySetter = `export const setCurrency = block_instance => {\n    // TSFX_BLOCKLY_USD_CURRENCY_V1: keep displayed risk and stake currency aligned to the USD-only Demo plan.\n    const currency_field = block_instance.getField('CURRENCY_LIST');\n    currency_field?.setValue(getCurrencyDisplayCode('USD'));\n};`;
    if (!currencyUtils.includes(currencySetter)) throw new Error("Deriv currency setter changed; update the USD Blockly currency patch.");
    currencyUtils = currencyUtils.replace(currencySetter, usdCurrencySetter);
    await writeFile(currencyUtilsPath, currencyUtils);
  }

  const clientStorePath = path.join(source, "src/stores/client-store.ts");
  let clientStore = await readFile(clientStorePath, "utf8");
  if (!clientStore.includes("TSFX_BLOCKLY_DEFAULT_CURRENCY_USD_V1")) {
    const currencyAnchor = "    currency = 'AUD';";
    if (!clientStore.includes(currencyAnchor)) throw new Error("Deriv client currency default changed; update the USD Blockly currency patch.");
    clientStore = clientStore.replace(currencyAnchor, "    // TSFX_BLOCKLY_DEFAULT_CURRENCY_USD_V1: match the USD Demo Blockly session before account data loads.\n    currency = 'USD';");
    await writeFile(clientStorePath, clientStore);
  }

  const appContentPath = path.join(source, "src/app/app-content.jsx");
  let appContent = await readFile(appContentPath, "utf8");
  if (!appContent.includes("TSFX_BLOCKLY_STARTUP_FALLBACK_V1")) {
    const stateAnchor = "    const [is_loading, setIsLoading] = React.useState(true);";
    if (!appContent.includes(stateAnchor)) throw new Error("Deriv app startup state changed; update the Blockly startup patch.");
    appContent = appContent.replace(stateAnchor, `${stateAnchor}\n    const has_initialized_app = React.useRef(false);`);

    const mountAnchor = "    const changeActiveSymbolLoadingState = () => {\n        init();";
    const mountReplacement = `    const initializeStoresOnce = () => {
        if (has_initialized_app.current) return;
        has_initialized_app.current = true;
        init();
    };

    // TSFX_BLOCKLY_STARTUP_FALLBACK_V1: mount the local Blockly editor even if
    // the isolated Deriv socket cannot connect. Demo runs remain server gated.
    React.useEffect(() => {
        const fallback = window.setTimeout(() => {
            initializeStoresOnce();
            setIsLoading(false);
        }, 8000);
        return () => window.clearTimeout(fallback);
    }, []);

    const changeActiveSymbolLoadingState = () => {
        initializeStoresOnce();`;
    if (!appContent.includes(mountAnchor)) throw new Error("Deriv app initialization anchor changed; update the Blockly startup patch.");
    appContent = appContent.replace(mountAnchor, mountReplacement);

    const socketAnchor = "        if (is_api_initialized) {\n            init();";
    if (!appContent.includes(socketAnchor)) throw new Error("Deriv socket initialization anchor changed; update the Blockly startup patch.");
    appContent = appContent.replace(socketAnchor, "        if (is_api_initialized) {\n            initializeStoresOnce();");

    const symbolsAnchor = `            active_symbols.retrieveActiveSymbols(true).then(() => {
                setIsLoading(false);
            });`;
    const symbolsReplacement = `            active_symbols.retrieveActiveSymbols(true)
                .catch(error => console.warn("Deriv active-symbol refresh failed; keeping Blockly available.", error))
                .finally(() => setIsLoading(false));`;
    if (!appContent.includes(symbolsAnchor)) throw new Error("Deriv active-symbol initialization anchor changed; update the Blockly startup patch.");
    appContent = appContent.replace(symbolsAnchor, symbolsReplacement);
  }
  if (!appContent.includes("TSFX_BLOCKLY_STARTUP_FALLBACK_V2")) {
    const fallbackStart = appContent.indexOf("        const fallback = window.setTimeout(() => {");
    const fallbackEndMarker = "        }, 8000);";
    const fallbackEnd = appContent.indexOf(fallbackEndMarker, fallbackStart);
    if (fallbackStart < 0 || fallbackEnd < 0) throw new Error("Deriv Blockly startup fallback block changed; update the startup recovery patch.");
    const recoverableFallback = `        const fallback = window.setTimeout(() => {
            console.info("TSFX_BLOCKLY_STARTUP_FALLBACK_V2: always clear the editor loading screen.");
            try { initializeStoresOnce(); }
            catch (error) { console.error("Blockly startup initialization failed; showing the editor shell.", error); }
            finally { setIsLoading(false); }
        }, 8000);`;
    appContent = appContent.slice(0, fallbackStart) + recoverableFallback + appContent.slice(fallbackEnd + fallbackEndMarker.length);
  }
  await writeFile(appContentPath, appContent);

  // The outer suspense screen waits forever on iOS when a lazy editor chunk
  // is delayed or served from a stale alias. Import the three boot-critical
  // editor components in the entry bundle so Blockly can mount from one
  // deployment's initial assets.
  const appEntryPath = path.join(source, "src/app/App.tsx");
  let appEntry = await readFile(appEntryPath, "utf8");
  if (!appEntry.includes("TSFX_STATIC_EDITOR_ENTRY_IMPORTS_V1")) {
    const reactImport = "import { lazy, Suspense } from 'react';";
    const lazyImports = "const Layout = lazy(() => import('../components/layout'));\nconst AppRoot = lazy(() => import('./app-root'));";
    if (!appEntry.includes(reactImport) || !appEntry.includes(lazyImports)) throw new Error("Deriv App lazy-import anchors changed; update the static editor import patch.");
    appEntry = appEntry.replace(reactImport, "import { Suspense } from 'react';\nimport Layout from '../components/layout';\nimport AppRoot from './app-root';");
    appEntry = appEntry.replace(lazyImports, "// TSFX_STATIC_EDITOR_ENTRY_IMPORTS_V1: include the workspace shell in the initial editor bundle.");
    await writeFile(appEntryPath, appEntry);
  }

  const appRootPath = path.join(source, "src/app/app-root.tsx");
  let appRoot = await readFile(appRootPath, "utf8");
  if (!appRoot.includes("TSFX_STATIC_EDITOR_ROOT_IMPORTS_V1")) {
    const reactImport = "import { lazy, Suspense, useEffect, useRef, useState } from 'react';";
    const observerImport = "import { observer } from 'mobx-react-lite';";
    const lazyImport = "const AppContent = lazy(() => import('./app-content'));";
    if (!appRoot.includes(reactImport) || !appRoot.includes(observerImport) || !appRoot.includes(lazyImport)) throw new Error("Deriv AppRoot lazy-import anchors changed; update the static editor import patch.");
    appRoot = appRoot.replace(reactImport, "import { Suspense, useEffect, useRef, useState } from 'react';");
    appRoot = appRoot.replace(observerImport, `${observerImport}\nimport AppContent from './app-content';`);
    appRoot = appRoot.replace(lazyImport, "// TSFX_STATIC_EDITOR_ROOT_IMPORTS_V1: include Blockly content with the initial editor bundle.");
    await writeFile(appRootPath, appRoot);
  }

  const appStorePath = path.join(source, "src/stores/app-store.ts");
  let appStore = await readFile(appStorePath, "utf8");
  const workspaceAnchor = `        blockly_store.setLoading(true);
        await DBot.initWorkspace('/', this.dbot_store, this.api_helpers_store, ui.is_mobile, false);

        blockly_store.setContainerSize();
        blockly_store.setLoading(false);`;
  const workspaceReplacement = `        blockly_store.setLoading(true);
        try {
            // Keep Deriv's official starter trade_definition and workspace blocks visible.
            await DBot.initWorkspace('/', this.dbot_store, this.api_helpers_store, ui.is_mobile, false);
            blockly_store.setContainerSize();
        } catch (error) {
            console.error('Blockly workspace initialization failed:', error);
        } finally {
            blockly_store.setLoading(false);
        }`;
  if (!appStore.includes(workspaceReplacement)) {
    if (!appStore.includes(workspaceAnchor)) throw new Error("Deriv Blockly workspace initialization anchor changed; update the startup recovery patch.");
    appStore = appStore.replace(workspaceAnchor, workspaceReplacement);
    await writeFile(appStorePath, appStore);
  }

  const dbotPath = path.join(source, "src/external/bot-skeleton/scratch/dbot.js");
  let dbot = await readFile(dbotPath, "utf8");
  const savedWorkspaceAnchor = "        const recent_files = await getSavedWorkspaces();";
  const savedWorkspaceReplacement = `        // TSFX_FRESH_DERIV_WORKSPACE_V2: selected bots always start from the official clean DBot template.
        const startFreshWorkspace = new URLSearchParams(window.location.search).get('tsfx_fresh') === '1';
        const recent_files = startFreshWorkspace ? [] : await getSavedWorkspaces();`;
  if (!dbot.includes(savedWorkspaceReplacement)) {
    if (!dbot.includes(savedWorkspaceAnchor)) throw new Error("Deriv saved-workspace initialization anchor changed; update the fresh Blockly reset patch.");
    dbot = dbot.replace(savedWorkspaceAnchor, savedWorkspaceReplacement);
    await writeFile(dbotPath, dbot);
  }
};

if (rebuild) {
  await patchVendorStartup();
  run("npm", ["ci", "--include=dev", "--ignore-scripts"]);
  run("npm", ["run", "generate:brand-css"]);
  await rm(dist, { recursive: true, force: true });
  run("npm", ["run", "build"]);
}

await rm(destination, { recursive: true, force: true });
await mkdir(path.dirname(destination), { recursive: true });
await cp(dist, destination, { recursive: true });

const localStorageShim = `<script>
(() => {
  const isolatedBlockly = new URLSearchParams(window.location.search).get("native_deriv") === "1";
  const memoryStorage = () => {
    const values = new Map();
    return {
      get length() { return values.size; },
      key(index) { return [...values.keys()][index] ?? null; },
      getItem(key) { return values.has(String(key)) ? values.get(String(key)) : null; },
      setItem(key, value) { values.set(String(key), String(value)); },
      removeItem(key) { values.delete(String(key)); },
      clear() { values.clear(); }
    };
  };
  for (const name of ["localStorage", "sessionStorage"]) {
    if (isolatedBlockly) {
      // TSFX_BLOCKLY_MEMORY_ONLY_STORAGE_V1: the embedded editor cannot reuse a separate Deriv login.
      try { Object.defineProperty(window, name, { configurable: true, value: memoryStorage() }); }
      catch { try { window[name].clear(); } catch {} }
      continue;
    }
    try { window[name].setItem("__tsfx_check", "1"); window[name].removeItem("__tsfx_check"); }
    catch { Object.defineProperty(window, name, { configurable: false, value: memoryStorage() }); }
  }
})();
</script>`;

const safetyShim = `<script>
(() => {
  const strategyId = new URLSearchParams(window.location.search).get("senfx_strategy");
  const updateMobileViewport = () => {
    const height = window.visualViewport?.height || window.innerHeight;
    document.documentElement.style.setProperty("--tsfx-mobile-vh", height + "px");
    requestAnimationFrame(() => {
      const workspace = window.Blockly?.derivWorkspace;
      if (workspace) window.Blockly?.svgResize?.(workspace);
    });
  };
  updateMobileViewport();
  window.addEventListener("resize", updateMobileViewport, { passive: true });
  window.visualViewport?.addEventListener("resize", updateMobileViewport, { passive: true });
  window.visualViewport?.addEventListener("scroll", updateMobileViewport, { passive: true });
  // TSFX_BLOCKLY_CONTAINER_RESIZE_V1: the embedded phone layout settles after
  // Blockly initializes. Resize its SVG when the host gets its final dimensions.
  let observedBlocklyHost = null;
  let resizeMountAttempts = 0;
  const resizeBlocklyToHost = () => {
    const workspace = window.Blockly?.derivWorkspace;
    const host = document.querySelector(".bot-builder") || document.getElementById("scratch_div");
    if (!host || !workspace) return false;
    const bounds = host.getBoundingClientRect();
    if (bounds.width < 1 || bounds.height < 1) return false;
    window.Blockly?.svgResize?.(workspace);
    return true;
  };
  const blocklyHostObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(() => requestAnimationFrame(resizeBlocklyToHost))
    : null;
  const mountBlocklyResizeObserver = () => {
    const host = document.querySelector(".bot-builder") || document.getElementById("scratch_div");
    if (host && host !== observedBlocklyHost) {
      if (observedBlocklyHost) blocklyHostObserver?.unobserve(observedBlocklyHost);
      observedBlocklyHost = host;
      blocklyHostObserver?.observe(host);
    }
    if (!resizeBlocklyToHost() && resizeMountAttempts++ < 120) window.setTimeout(mountBlocklyResizeObserver, 250);
  };
  mountBlocklyResizeObserver();
  if (!document.getElementById("tsfx-mobile-blockly-layout")) {
    const style = document.createElement("style");
    style.id = "tsfx-mobile-blockly-layout";
    style.textContent = "@media(max-width:768px){.bot{--bot-content-height:max(360px,calc(var(--tsfx-mobile-vh,100dvh) - 140px));--tab-content-height-mobile:max(400px,calc(var(--tsfx-mobile-vh,100dvh) - 126px))}.main{height:calc(var(--tsfx-mobile-vh,100dvh) - 60px)}.bot-builder{height:max(400px,calc(var(--tsfx-mobile-vh,100dvh) - 126px))}#scratch_div{height:max(360px,calc(var(--tsfx-mobile-vh,100dvh) - 140px))!important}.bot-builder .injectionDiv{height:max(360px,calc(var(--tsfx-mobile-vh,100dvh) - 164px))!important}}";
    (document.head || document.documentElement).appendChild(style);
  }
  let runState = { canRun: false, running: false, workerConnected: false, linkedDerivConnected: false, currency: null, message: "Using the Deriv Demo account linked to Trade Scheme…", activity: [], progress: null };
  let nativeStatusNodes = [];
  let nativeStatusLastSearchAt = 0;
  const syncNativeRunStatus = () => {
    if (!nativeStatusNodes.some(node => node.isConnected) && Date.now() - nativeStatusLastSearchAt > 1500) {
      nativeStatusLastSearchAt = Date.now();
      nativeStatusNodes = [...document.querySelectorAll("span,div,p")].filter(node =>
        node.childElementCount === 0 && /^(?:Bot is not running|Bot is running|Linked Deriv Demo · Trade Scheme worker starting|Linked Deriv Demo · Trade Scheme worker active)$/i.test((node.textContent || "").trim())
      );
    }
    const label = !runState.running ? "Bot is not running" :
      runState.workerConnected ? "Linked Deriv Demo · Trade Scheme worker active" : "Linked Deriv Demo · Trade Scheme worker starting";
    for (const node of nativeStatusNodes) if (node.isConnected && node.textContent !== label) node.textContent = label;
  };
  const renderLiveTransactions = () => {
    const panel = document.querySelector(".transactions");
    const scroll = panel?.querySelector(".transactions__scrollbar");
    if (!panel || !scroll) return;
    let ledger = panel.querySelector("[data-tsfx-live-ledger]");
    if (!ledger) {
      ledger = document.createElement("section");
      ledger.dataset.tsfxLiveLedger = "true";
      ledger.setAttribute("aria-live", "polite");
      ledger.style.cssText = "width:100%;height:100%;box-sizing:border-box;padding:10px 10px 14px;font:500 12px/1.35 system-ui,sans-serif;color:#e8eef7;background:#10151e;overflow:auto";
      scroll.prepend(ledger);
    }
    for (const child of [...scroll.children]) {
      if (child !== ledger && child.style.display !== "none") child.style.setProperty("display", "none", "important");
    }
    const rows = Array.isArray(runState.activity) ? runState.activity : [];
    const progress = runState.progress || {};
    const snapshot = JSON.stringify({ rows, progress, running:runState.running, connected:runState.workerConnected, message:runState.message });
    if (ledger.dataset.snapshot === snapshot) return;
    ledger.dataset.snapshot = snapshot;
    ledger.replaceChildren();
    const live = document.createElement("div");
    live.style.cssText = "display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:8px 9px;margin-bottom:8px;border-radius:8px;background:#171e29;color:#dbe6f5;font-weight:700";
    const state = document.createElement("span");
    state.textContent = !runState.running ? "Demo run stopped" : runState.workerConnected ? "Linked Deriv Demo · Trade Scheme worker scanning safely" : "Connecting to Demo worker";
    const counts = document.createElement("span");
    counts.style.cssText = "color:#98a9be;font-variant-numeric:tabular-nums";
    counts.textContent = (progress.tradesAttempted||0)+" trades · "+(progress.pending||0)+" pending · "+(progress.wins||0)+" won · "+(progress.losses||0)+" lost";
    live.append(state, counts);
    ledger.appendChild(live);
    const header = document.createElement("div");
    header.style.cssText = "display:grid;grid-template-columns:minmax(76px,.9fr) minmax(95px,1.15fr) minmax(100px,1fr);gap:5px;align-items:center;padding:7px 3px;color:#9eacc0;border-bottom:1px solid #2a3443;font-size:10px;font-weight:700;text-transform:uppercase";
    header.innerHTML = "<span>Type</span><span>Entry / Exit spot</span><span style='text-align:right'>Buy price and P/L</span>";
    ledger.appendChild(header);
    const gridStyle = "display:grid;grid-template-columns:minmax(76px,.9fr) minmax(95px,1.15fr) minmax(100px,1fr);gap:5px;align-items:center;min-width:0";
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.style.cssText = "padding:22px 8px;text-align:center;color:#8998aa";
      empty.textContent = runState.running ? "Waiting for the first qualifying contract…" : "No Demo transactions yet for this run.";
      ledger.appendChild(empty);
    } else {
      rows.forEach(row => {
        const item = document.createElement("div");
        item.style.cssText = gridStyle+";padding:9px 3px;border-bottom:1px solid #202a38";
        const type = document.createElement("div");
        type.style.cssText = "min-width:0;font-weight:700;overflow-wrap:anywhere";
        const contract = String(row.contractType||row.signalKind||"Trade").replaceAll("_"," ");
        type.append(document.createTextNode(contract+" · "+String(row.marketSymbol||"")));
        const stateLine = document.createElement("small");
        const status = String(row.status||"").toLowerCase();
        const noPurchase = ["skipped","expired","rejected","cancelled","quoted","reserved"].includes(status) &&
          !row.buyRequestedAt && !row.contractId && (row.buyPrice === null || row.buyPrice === undefined);
        const settled = row.profit !== null && row.profit !== undefined;
        const won = settled && Number(row.profit) > 0;
        const lost = settled && Number(row.profit) < 0;
        const resultText = noPurchase
          ? (status === "skipped" ? "Skipped · no purchase sent" :
            ["quoted","reserved"].includes(status) ? "Quote reserved · no purchase sent" :
            status.charAt(0).toUpperCase()+status.slice(1)+" · no purchase sent")
          : won ? "Won" : lost ? "Lost" : settled ? "Settled" : status.replaceAll("_"," ") || "Pending";
        stateLine.style.cssText = "display:block;margin-top:3px;font-size:10px;font-weight:700;color:"+(won?"#37d99a":lost?"#ff7186":"#96a5b8");
        stateLine.textContent = resultText;
        type.appendChild(stateLine);
        if (["quoted","reserved","buy_unknown","open","skipped","rejected","expired","cancelled"].includes(status)) {
          const pendingInfo = document.createElement("small");
          pendingInfo.style.cssText = "display:block;margin-top:3px;color:"+(noPurchase?"#f7a76d":"#f7c66d")+";font-size:10px;line-height:1.35;overflow-wrap:anywhere";
          const ageMs = Number(row.pendingAgeMs);
          const age = Number.isFinite(ageMs) ? (ageMs < 60000 ? Math.floor(ageMs/1000)+"s" : Math.floor(ageMs/60000)+"m "+Math.floor((ageMs%60000)/1000)+"s") : "—";
          pendingInfo.textContent = noPurchase
            ? String(row.pendingReason||"Candidate skipped before purchase")
            : String(row.pendingReason||"Pending reconciliation")+" · "+String(row.reconciliationStatus||"status unknown").replaceAll("_"," ")+(Number.isFinite(ageMs)?" · age "+age:"");
          type.appendChild(pendingInfo);
        }
        const spot = document.createElement("span");
        spot.style.cssText = "font-size:10px;line-height:1.4;font-variant-numeric:tabular-nums;overflow-wrap:anywhere";
        const entry = row.entrySpot !== null && row.entrySpot !== undefined && Number.isFinite(Number(row.entrySpot)) ? Number(row.entrySpot).toLocaleString(undefined,{maximumFractionDigits:8}) : "—";
        const exit = row.exitSpot !== null && row.exitSpot !== undefined && Number.isFinite(Number(row.exitSpot)) ? Number(row.exitSpot).toLocaleString(undefined,{maximumFractionDigits:8}) : "—";
        spot.textContent = entry+" / "+exit;
        const value = document.createElement("div");
        value.style.cssText = "min-width:0;text-align:right;font-size:10px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere";
        const buyValue = row.buyPrice !== null && row.buyPrice !== undefined && Number.isFinite(Number(row.buyPrice)) ? Number(row.buyPrice) : noPurchase ? NaN : Number(row.stake);
        const buy = Number.isFinite(buyValue) ? buyValue.toFixed(2) : "—";
        const pnl = noPurchase ? "Not purchased" : row.profit===null||row.profit===undefined ? "Pending" : ((Number(row.profit)>=0?"+":"")+Number(row.profit).toFixed(2));
        const buyLine = document.createElement("span");
        buyLine.style.cssText = "display:block;color:#d9e3ef";
        buyLine.textContent = noPurchase ? "Purchase not sent" : String(row.currency||"USD")+" "+buy;
        const pnlLine = document.createElement("strong");
        pnlLine.style.cssText = "display:block;margin-top:2px;color:"+(noPurchase?"#f7a76d":won?"#37d99a":lost?"#ff7186":"#96a5b8");
        pnlLine.textContent = pnl;
        const stakeLine = document.createElement("small");
        stakeLine.style.cssText = "display:block;margin-top:2px;color:#8292a7";
        stakeLine.textContent = noPurchase
          ? "Requested stake "+String(row.currency||"USD")+" "+(Number.isFinite(Number(row.stake))?Number(row.stake).toFixed(2):"—")+" · not placed"
          : "Stake "+String(row.currency||"USD")+" "+(Number.isFinite(Number(row.stake))?Number(row.stake).toFixed(2):"—");
        value.append(buyLine,pnlLine,stakeLine);
        item.append(type,spot,value);
        ledger.appendChild(item);
      });
    }
    const totals = document.createElement("div");
    totals.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:12px 5px;margin-top:10px;background:#171e29;border:1px solid #252f3e;border-radius:8px;text-align:center";
    const net = Number(progress.netVirtualProfit||0);
    const metrics = [
      ["Total stake","USD "+Number(progress.totalStake||0).toFixed(2)],
      ["Total payout","USD "+Number(progress.totalPayout||0).toFixed(2)],
      ["No. of runs",String(progress.tradesAttempted||0)],
      ["Contracts lost",String(progress.losses||0)],
      ["Contracts won",String(progress.wins||0)],
      ["Total profit/loss",(net>=0?"+":"")+"USD "+net.toFixed(2)],
    ];
    metrics.forEach(([title,value]) => {
      const metric = document.createElement("div");
      const label = document.createElement("strong");
      label.style.cssText = "display:block;font-size:9px;line-height:1.25;color:#9eacc0";
      label.textContent = title;
      const amount = document.createElement("span");
      const isNet = title === "Total profit/loss";
      amount.style.cssText = "display:block;margin-top:4px;font-size:10px;font-weight:700;font-variant-numeric:tabular-nums;color:"+(isNet?(net>=0?"#37d99a":"#ff7186"):"#e8eef7");
      amount.textContent = value;
      metric.append(label,amount);
      totals.appendChild(metric);
    });
    ledger.appendChild(totals);
    const latest = rows[0];
    const latestSettled = latest && latest.profit !== null && latest.profit !== undefined;
    const latestWon = latestSettled && Number(latest.profit) > 0;
    const latestLost = latestSettled && Number(latest.profit) < 0;
    const footer = document.createElement("div");
    footer.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding:8px 9px;border-radius:7px;background:#171e29";
    const footerState = document.createElement("strong");
    footerState.style.cssText = "color:"+(latestWon?"#37d99a":latestLost?"#ff7186":"#dbe6f5");
    footerState.textContent = latestWon?"Won":latestLost?"Lost":runState.running?"Buying contract":"Run stopped";
    const footerProgress = document.createElement("span");
    footerProgress.style.cssText = "font-size:10px;color:#96a5b8";
    footerProgress.textContent = latestSettled ? "Last contract settled" : runState.workerConnected ? "Worker connected" : "Waiting for worker";
    footer.append(footerState,footerProgress);
    ledger.appendChild(footer);
  };
  const postToParent = (type, payload = {}) => {
    if (!window.parent || window.parent === window) return;
    window.parent.postMessage({ source: "TSFX_BLOCKLY", type, ...payload }, "*");
  };
  const numberInput = (block, name) => {
    const target = block?.getInputTargetBlock?.(name);
    if (!target) return null;
    const read = valueBlock => {
      if (!valueBlock || !["math_number", "math_number_positive"].includes(valueBlock.type)) return null;
      const value = Number(valueBlock.getFieldValue("NUM")); return Number.isFinite(value) ? value : null;
    };
    const direct = read(target); if (direct !== null) return direct;
    if (target.type !== "variables_get") return null;
    const variableId = target.getFieldValue?.("VAR");
    const workspace = window.Blockly?.derivWorkspace;
    const setter = (workspace?.getAllBlocks?.(false) || []).find(item => item.type === "variables_set" && item.getFieldValue?.("VAR") === variableId);
    return read(setter?.getInputTargetBlock?.("VALUE"));
  };
  const currentPlan = () => {
    const workspace = window.Blockly?.derivWorkspace;
    const blocks = workspace?.getAllBlocks?.(false) || [];
    const market = blocks.find(block => block.type === "trade_definition_market");
    const tradeType = blocks.find(block => block.type === "trade_definition_tradetype");
    const contractType = blocks.find(block => block.type === "trade_definition_contracttype");
    const options = blocks.find(block => block.type === "trade_definition_tradeoptions");
    const sessionRisk = blocks.find(block => block.type === "tsfx_session_risk");
    return {
      strategyId,
      marketCategory: market?.getFieldValue?.("MARKET_LIST"),
      marketSymbol: market?.getFieldValue?.("SYMBOL_LIST"),
      tradeTypeCategory: tradeType?.getFieldValue?.("TRADETYPECAT_LIST"),
      tradeType: tradeType?.getFieldValue?.("TRADETYPE_LIST"),
      contractType: contractType?.getFieldValue?.("TYPE_LIST"),
      currency: options?.getFieldValue?.("CURRENCY_LIST"),
      stake: numberInput(options, "AMOUNT"),
      // TSFX_MARTINGALE_DOUBLE_AFTER_LOSS_V1: fixed 2x recovery; not an extra visible block.
      martingaleMultiplier: 2,
      recoveryMode: 1,
      recoveryDigits: 1,
      sessionStopLoss: Number(sessionRisk?.getFieldValue?.("STOP_LOSS")),
      sessionTakeProfit: Number(sessionRisk?.getFieldValue?.("TAKE_PROFIT")),
      demoAuthorized: sessionRisk?.getFieldValue?.("DEMO_AUTHORIZED") === "TRUE",
    };
  };
  const expectedContract = () => {
    if (strategyId === "vertex-digits" || strategyId === "cadence-sequence") return { category: "digits", type: "matchesdiffers" };
    if (strategyId === "regent-parity") return { category: "digits", type: "evenodd" };
    return { category: "callput", type: "callput" };
  };
  const isSupportedPlan = () => {
    const plan = currentPlan(); const expected = expectedContract();
    return plan.strategyId === strategyId &&
      plan.marketCategory === "synthetic_index" && /^[A-Za-z0-9_]{2,30}$/.test(String(plan.marketSymbol || "")) &&
      plan.tradeTypeCategory === expected.category && plan.tradeType === expected.type &&
      String(plan.contractType || "").toLowerCase() === "both" &&
      Boolean(runState.currency) && plan.currency === runState.currency && plan.currency === "USD" &&
      Number.isFinite(plan.stake) && plan.stake > 0 && plan.stake <= 1000 &&
      Number.isFinite(plan.sessionStopLoss) && plan.sessionStopLoss >= plan.stake && plan.sessionStopLoss <= 100000 &&
      Number.isFinite(plan.sessionTakeProfit) && plan.sessionTakeProfit > 0 && plan.sessionTakeProfit <= 1000 &&
      plan.demoAuthorized === true;
  };
  const invalidPlanCode = plan => {
    if (!Number.isFinite(plan.stake) || plan.stake <= 0) return "BLOCKLY_STAKE_REQUIRED";
    if (!Number.isFinite(plan.sessionStopLoss) || plan.sessionStopLoss <= 0 || plan.sessionStopLoss > 100000) return "BLOCKLY_SESSION_STOP_LOSS_REQUIRED";
    if (plan.sessionStopLoss < plan.stake) return "SESSION_STOP_LOSS_BELOW_STAKE";
    if (!Number.isFinite(plan.sessionTakeProfit) || plan.sessionTakeProfit <= 0 || plan.sessionTakeProfit > 1000) return "BLOCKLY_SESSION_TAKE_PROFIT_REQUIRED";
    if (plan.demoAuthorized !== true) return "BLOCKLY_DEMO_AUTHORIZATION_REQUIRED";
    return "BLOCKLY_CONTRACT_DOES_NOT_MATCH_STRATEGY";
  };
    let lastRunActivationAt = 0;
  const handleRun = event => {
    const touchActivation = event.type === "touchend" || (event.type === "pointerup" && event.pointerType === "touch");
    if (!touchActivation && event.type !== "click") return;
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const run = target?.closest?.("#db-animation__run-button");
    if (!run) return;
    const now = Date.now();
    if (now - lastRunActivationAt < 700) {
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    lastRunActivationAt = now;
    if (!strategyId || !runState.canRun && !runState.running) {
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      postToParent("PLAN_ERROR", { code: !strategyId ? "SELECT_CURRENT_BOT_FIRST" : runState.message || "DEMO_RUN_NOT_READY" });
      return;
    }
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
    if (runState.running) {
      postToParent("STOP");
      return;
    }
    if (!isSupportedPlan()) {
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      const pendingPlan = currentPlan();
      const code = runState.currency && pendingPlan.currency !== runState.currency
        ? "BLOCKLY_CURRENCY_SYNC_REQUIRED"
        : invalidPlanCode(pendingPlan);
      postToParent("PLAN_ERROR", { code });
      return;
    }
    const plan = currentPlan();
    if (!runState.currency || plan.currency !== runState.currency) {
      postToParent("PLAN_ERROR", { code: "BLOCKLY_CURRENCY_SYNC_REQUIRED" });
      return;
    }
    if (plan.currency !== "USD") {
      postToParent("PLAN_ERROR", { code: "UNSUPPORTED_BLOCKLY_CURRENCY" });
      return;
    }
    postToParent("RUN", { plan });
  };
  // Capture on document before the vendor's React handler. The vendor handler
  // opens its own login dialog when its isolated Deriv client is unauthenticated;
  // Trade Scheme's signed-in Demo bridge owns this Run action instead.
  document.addEventListener("pointerup", handleRun, true);
  document.addEventListener("touchend", handleRun, true);
  document.addEventListener("click", handleRun, true);
  window.addEventListener("message", event => {
    if (event.source !== window.parent || event.data?.source !== "TSFX_TRADE_SCHEME_PARENT") return;
    let host = "";
    try { host = new URL(event.origin).hostname; } catch { return; }
    if (host !== "tradesche.com" && host !== "www.tradesche.com" && !host.endsWith(".vercel.app")) return;
    if (event.data.type !== "RUN_STATE") return;
    runState = {
      canRun: event.data.canRun === true,
      running: event.data.running === true,
      workerConnected: event.data.workerConnected === true,
      // TSFX_PARENT_DERIV_CONNECTION_V1: show only the server-verified parent account state.
      linkedDerivConnected: event.data.linkedDerivConnected === true,
      currency: event.data.currency === "USD" ? "USD" : event.data.currency === "AUD" ? "AUD" : null,
      message: String(event.data.message || ""),
      activity: Array.isArray(event.data.activity) ? event.data.activity.slice(0,100) : [],
      progress: event.data.progress && typeof event.data.progress === "object" ? event.data.progress : null,
    };
    apply();
  });
  const syncWorkspaceGuidance = () => {
    const header = document.querySelector(".app-header");
    if (!header) return;
    const guestActions = [...header.querySelectorAll(".auth-actions")].find(actions =>
      /\b(?:Log in|Sign up)\b/i.test(actions.textContent || "")
    );
    if (guestActions) {
      guestActions.style.setProperty("display", "none", "important");
      guestActions.setAttribute("aria-hidden", "true");
    }
    let note = header.querySelector("[data-tsfx-editor-guidance]");
    if (!note) {
      note = document.createElement("div");
      note.dataset.tsfxEditorGuidance = "true";
      note.setAttribute("role", "status");
      note.style.cssText = "margin-left:auto;max-width:140px;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box;padding:6px 8px;color:#334155;font:600 11px/1.25 system-ui,sans-serif;white-space:nowrap";
      header.appendChild(note);
    }
    const guidance = runState.linkedDerivConnected
      ? "Demo · " + (runState.currency || "linked")
      : "Demo unverified";
    if (note.textContent !== guidance) note.textContent = guidance;
  };
  const dismissFirstRunBuilderGuide = () => {
    if (!strategyId) return;
    const dialog = document.querySelector(".dc-dialog.tour-dialog");
    const title = dialog?.querySelector(".dc-dialog__content__header")?.textContent?.trim() || "";
    if (!dialog || !/bot builder guide/i.test(title)) return;
    const skip = [...dialog.querySelectorAll("button, [role=button], .dc-dialog__button")].find(button =>
      button.textContent?.trim() === "Skip"
    );
    if (skip && !skip.dataset.tsfxDismissRequested) {
      skip.dataset.tsfxDismissRequested = "true";
      skip.click();
    }
  };
  const syncStrategyMenus = () => {
    if (!strategyId) return;
    const workspace = window.Blockly?.derivWorkspace;
    const blocks = workspace?.getAllBlocks?.(false) || [];
    const expected = expectedContract();
    const categoryLabel = expected.category === "digits" ? "Digits" : "Up/Down";
    const typeLabels = { callput: "Rise/Fall", matchesdiffers: "Matches/Differs", evenodd: "Even/Odd" };
    const install = (field, options, value) => {
      if (!field?.updateOptions) return;
      const current = field.getOptions?.() || [];
      if (field.getValue?.() === value && current.length === options.length && current.every((item, index) => item[1] === options[index][1])) return;
      // TSFX_STRATEGY_STATIC_MENUS_V1: keep the selected bot's validated Deriv choices usable
      // without starting a second account or market-data connection inside the iframe.
      field.updateOptions(options, { default_value: value, should_pretend_empty: true, should_trigger_event: false });
    };
    const tradeType = blocks.find(block => block.type === "trade_definition_tradetype");
    install(tradeType?.getField?.("TRADETYPECAT_LIST"), [[categoryLabel, expected.category]], expected.category);
    install(tradeType?.getField?.("TRADETYPE_LIST"), [[typeLabels[expected.type] || expected.type, expected.type]], expected.type);
    const contractType = blocks.find(block => block.type === "trade_definition_contracttype");
    install(contractType?.getField?.("TYPE_LIST"), [["Both", "both"]], "both");
  };
  const syncStakeCurrency = () => {
    const workspace = window.Blockly?.derivWorkspace;
    const optionBlocks = workspace?.getAllBlocks?.(false)?.filter(block => block.type === "trade_definition_multiplier") || [];
    for (const options of optionBlocks) {
      const field = options?.getField?.("CURRENCY_LIST");
      if (field && field.getValue?.() !== "USD") field.setValue("USD");
    }
  };
  const apply = () => {
    syncStrategyMenus();
    syncStakeCurrency();
    if (!document.getElementById("tsfx-preview-auth-style")) {
      const style = document.createElement("style");
      style.id = "tsfx-preview-auth-style";
      style.textContent = ".app-header .auth-actions{display:none!important;visibility:hidden!important}";
      (document.head || document.documentElement).appendChild(style);
    }
    syncWorkspaceGuidance();
    syncNativeRunStatus();
    renderLiveTransactions();
    dismissFirstRunBuilderGuide();
    const run = document.querySelector("#db-animation__run-button");
    if (run) {
      run.style.setProperty("touch-action", "manipulation", "important");
      run.style.setProperty("min-height", "56px", "important");
      run.style.setProperty("-webkit-tap-highlight-color", "transparent", "important");
      // TSFX_RUN_BUTTON_STATE_COLORS_V1: show a vivid green ready state and a red Stop state.
      if (runState.running) {
        run.dataset.tsfxRunState = "running";
        run.style.setProperty("background", "#f5222d", "important");
        run.style.setProperty("color", "#ffffff", "important");
        run.style.setProperty("border-color", "#f5222d", "important");
        run.style.setProperty("box-shadow", "0 0 22px rgba(245,34,45,.48)", "important");
        run.style.setProperty("opacity", "1", "important");
      } else if (runState.canRun === true) {
        run.dataset.tsfxRunState = "ready";
        run.style.setProperty("background", "#00e600", "important");
        run.style.setProperty("color", "#ffffff", "important");
        run.style.setProperty("border-color", "#00e600", "important");
        run.style.setProperty("box-shadow", "0 0 22px rgba(0,230,0,.48)", "important");
        run.style.setProperty("opacity", "1", "important");
      } else {
        delete run.dataset.tsfxRunState;
        for (const property of ["background", "color", "border-color", "box-shadow", "opacity"]) run.style.removeProperty(property);
      }
      const runLabel = runState.running ? "Stop virtual Demo bot" : "Run virtual Demo bot from Blockly";
      const supportedPlan = isSupportedPlan();
      const emptyWorkspace = !(window.Blockly?.derivWorkspace?.getAllBlocks?.(false)?.length);
      const parityWorkspace = strategyId === "regent-parity";
      const runTitle = parityWorkspace ? (runState.message || "Digits Even/Odd Demo execution is not enabled for this workspace.") : emptyWorkspace ? "Add Blockly blocks before running this bot." : supportedPlan ? (runState.message || "Run the mapped Trade Scheme FX strategy with supported Blockly trade settings. Virtual Demo only.") : strategyId ? invalidPlanCode(currentPlan()) : "Choose a current strategy before running.";
      const canUseRunButton = Boolean(strategyId) && (runState.running || runState.canRun);
      run.disabled = !canUseRunButton;
      if (run.getAttribute("aria-label") !== runLabel) run.setAttribute("aria-label", runLabel);
      const accessibleTitle = strategyId ? runTitle : "Open a current Trade Scheme FX bot to load its supported strategy in Blockly.";
      if (run.title !== accessibleTitle) run.title = accessibleTitle;
      const text = run.querySelector("span");
      // Keep the editor button caption aligned with the video; validation only controls whether it is enabled.
      const label = runState.running ? "Stop" : "Run";
      if (text && text.textContent !== label) text.textContent = label;
    }
    document.querySelectorAll('a[href*="oauth"], a[href*="authorize"]').forEach(link => {
      link.addEventListener("click", event => event.preventDefault(), { once: true });
    });
  };
  new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", apply, { once: true });
})();
</script>`;
const touchNumberFieldsShim = `<script>
(() => {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const fieldByGroup = new WeakMap();
  let workspaceRef = null;
  let attachedSvg = null;
  let scheduled = false;
  let lastActivation = null;
  let activePicker = null;
  const getWorkspace = () => workspaceRef || (workspaceRef = window.Blockly?.derivWorkspace || null);
  const cacheFields = workspace => {
    for (const block of workspace.getAllBlocks?.(false) || []) {
      for (const input of block.inputList || []) {
        for (const field of input.fieldRow || []) {
          const group = field.getSvgRoot?.();
          if (group) fieldByGroup.set(group, field);
        }
      }
    }
  };
  const findField = (workspace, group) => {
    const cached = fieldByGroup.get(group);
    if (cached) return cached;
    cacheFields(workspace);
    return fieldByGroup.get(group);
  };
  const openNumberPicker = field => {
    activePicker?.remove();
    const sourceBlock = field?.getSourceBlock?.();
    const isSessionLossField = sourceBlock?.type === "tsfx_session_risk" && sourceBlock.getField?.("STOP_LOSS") === field;
    const maximumAmount = isSessionLossField ? 100000 : 1000;
    const backdrop = document.createElement("div");
    backdrop.style.cssText = "position:fixed;inset:0;z-index:2147483646;background:rgba(8,21,37,.48);display:grid;place-items:center;padding:16px;box-sizing:border-box";
    const panel = document.createElement("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", "Enter an amount in USD");
    panel.style.cssText = "width:min(360px,100%);box-sizing:border-box;padding:20px;background:#fff;color:#102033;border:1px solid #cbd5e1;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.28);font:16px system-ui,sans-serif";
    const title = document.createElement("strong");
    title.textContent = "Type an amount";
    title.style.cssText = "display:block;margin:0 0 6px;font-size:18px";
    const hint = document.createElement("div");
    hint.textContent = "Enter a value from $0.01 to " + (isSessionLossField ? "$100,000" : "$1,000");
    hint.style.cssText = "margin:0 0 12px;color:#475569;font-size:14px";
    const input = document.createElement("input");
    input.type = "number";
    input.inputMode = "decimal";
    input.step = "0.01";
    input.min = "0.01";
    input.max = String(maximumAmount);
    input.autocomplete = "off";
    input.setAttribute("aria-label", "Amount in USD");
    input.style.cssText = "display:block;width:100%;min-height:52px;box-sizing:border-box;margin:0 0 16px;padding:10px 12px;font:18px system-ui,sans-serif;color:#102033;background:#fff;border:1px solid #64748b;border-radius:8px;touch-action:manipulation";
    const currentValue = Number(field.getValue?.());
    input.value = Number.isFinite(currentValue) && currentValue > 0 ? String(currentValue) : "";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:10px";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    const apply = document.createElement("button");
    apply.type = "button";
    apply.textContent = "Apply";
    for (const button of [cancel, apply]) {
      button.style.cssText = "flex:1;min-height:48px;padding:12px;border:1px solid #64748b;border-radius:8px;background:#f1f5f9;color:#102033;font:700 16px system-ui,sans-serif;touch-action:manipulation";
    }
    const updateApplyState = () => {
      const value = Number(input.value);
      apply.disabled = !input.value || !input.checkValidity() || !Number.isFinite(value) || value <= 0 || value > maximumAmount;
      apply.style.opacity = apply.disabled ? "0.55" : "1";
    };
    const close = () => {
      backdrop.remove();
      if (activePicker === backdrop) activePicker = null;
    };
    backdrop.addEventListener("click", event => {
      if (event.target === backdrop) close();
    });
    cancel.addEventListener("click", close);
    apply.addEventListener("click", () => {
      if (apply.disabled) return;
      field.setValue(input.value);
      close();
    });
    input.addEventListener("input", updateApplyState);
    input.addEventListener("keydown", event => {
      if (event.key === "Enter" && !apply.disabled) apply.click();
      if (event.key === "Escape") close();
    });
    panel.append(title, hint, input, actions);
    actions.append(cancel, apply);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    activePicker = backdrop;
    updateApplyState();
    input.focus({ preventScroll: true });
  };
  const attachTouchEditorFallback = (workspace, svg) => {
    if (attachedSvg === svg) return;
    attachedSvg = svg;
    const activateNumber = event => {
      if (event.type === "pointerup" && event.pointerType !== "touch") return;
      const group = event.target?.closest?.("g.blocklyEditableText");
      if (!group?.querySelector("rect[data-tsfx-touch-hit]")) return;
      const field = findField(workspace, group);
      if (!field || (field.isCurrentlyEditable && !field.isCurrentlyEditable()) || typeof field.setValue !== "function") return;
      const now = Date.now();
      if (lastActivation?.group === group && now - lastActivation.at < 700) return;
      lastActivation = { group, at: now };
      try {
        // Open a real HTML select in the trusted touch event; this avoids relying on mobile keyboard focus in Blockly's SVG editor.
        if (event.cancelable) event.preventDefault();
        openNumberPicker(field);
      } catch {
        lastActivation = null;
      }
    };
    svg.addEventListener("pointerup", activateNumber, true);
    svg.addEventListener("touchend", activateNumber, true);
  };
  const enhanceNumberFields = () => {
    scheduled = false;
    if (!window.matchMedia?.("(pointer: coarse)").matches && window.innerWidth > 768) return;
    const workspace = getWorkspace();
    const svg = workspace?.getParentSvg?.();
    if (!svg) return;
    cacheFields(workspace);
    attachTouchEditorFallback(workspace, svg);

    svg.querySelectorAll("g.blocklyEditableText").forEach(group => {
      const text = group.querySelector("text.blocklyText");
      const label = text?.textContent?.trim();
      if (!text || !/^-?\\d+(?:\\.\\d+)?$/.test(label || "") || group.querySelector(".blocklyDropdownRect")) return;
      try {
        const box = text.getBBox();
        const matrix = group.getScreenCTM();
        if (!matrix) return;
        const scaleX = Math.hypot(matrix.a, matrix.b) || 1;
        const scaleY = Math.hypot(matrix.c, matrix.d) || 1;
        const width = Math.max(box.width, 44 / scaleX);
        const height = Math.max(box.height, 44 / scaleY);
        let hitArea = group.querySelector("rect[data-tsfx-touch-hit]");
        if (!hitArea) {
          hitArea = document.createElementNS(svgNamespace, "rect");
          hitArea.dataset.tsfxTouchHit = "true";
          hitArea.setAttribute("fill", "transparent");
          hitArea.setAttribute("pointer-events", "all");
          group.insertBefore(hitArea, group.firstChild);
        }
        const bounds = {
          x: String(box.x - (width - box.width) / 2),
          y: String(box.y - (height - box.height) / 2),
          width: String(width),
          height: String(height),
        };
        for (const [name, value] of Object.entries(bounds)) {
          if (hitArea.getAttribute(name) !== value) hitArea.setAttribute(name, value);
        }
        if (group.style.touchAction !== "manipulation") group.style.touchAction = "manipulation";
      } catch {
        // Detached SVG fields can briefly reject getBBox while Blockly rerenders.
      }
    });
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(enhanceNumberFields);
  };
  const observe = () => {
    const workspace = getWorkspace();
    const svg = workspace?.getParentSvg?.();
    if (!svg) return false;
    new MutationObserver(schedule).observe(svg, { childList: true, subtree: true });
    workspace.addChangeListener?.(schedule);
    schedule();
    return true;
  };
  let attempts = 0;
  const mount = () => {
    if (observe() || ++attempts >= 120) return;
    window.setTimeout(mount, 250);
  };
  mount();
})();
</script>`;
const rewriteReferences = async directory => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await rewriteReferences(target);
    else if (/\.(?:html|js|css)$/.test(entry.name)) {
      const input = await readFile(target, "utf8");
      let output = input.replaceAll("/assets/", "/native-deriv/assets/")
        .replaceAll("/static/", "/native-deriv/static/");
      if (target === path.join(destination, "index.html")) {
        output = output.replace(/<script defer src="([^"]+)"><\/script>/g, '<script defer crossorigin="anonymous" src="$1"></script>');
      }
      // The root-mounted editor still emits lazy chunk URLs relative to `/`.
      // Point webpack's runtime base back at the vendored bundle so its async
      // CSS and JS chunks resolve under /native-deriv/ when the app is served
      // through the root route rewrite.
      if (target.includes(`${path.sep}static${path.sep}js${path.sep}`)) {
        output = output
          .replace('__webpack_require__.p = "/";', '__webpack_require__.p = "/native-deriv/";')
          .replace(/([A-Za-z_$][\w$]*)\.p="\/"/g, '$1.p="/native-deriv/"');

        // The upstream brand config contains HTTPS API base URLs, but this
        // editor passes the public endpoint directly to `new WebSocket`.
        // Use the matching secure WebSocket scheme and recognize Trade Scheme's
        // actual production hostname so production selects Deriv's production feed.
        output = output
          .replaceAll('bot.yourbrand.com', 'www.tradesche.com')
          .replace(
            'l=()=>{let e=window.location.hostname;return Object.values(a).includes(e)}',
            'l=()=>{let e=window.location.hostname;return Object.values(a).includes(e)||e==="trade-scheme-fx-clean.vercel.app"}',
          )
          .replace(
            /(STAGING:`\$\{)([^}]+)(\}options\/ws\/public`,PRODUCTION:`\$\{)([^}]+)(\}options\/ws\/public`)/,
            (_, stagingPrefix, stagingBase, productionPrefix, productionBase, suffix) =>
              `${stagingPrefix}${stagingBase}.replace(/^https:/,"wss:")${productionPrefix}${productionBase}.replace(/^https:/,"wss:")${suffix}`,
          );
      }
      if (target === path.join(destination, "index.html")) {
        output = output.replace("<head>", `<head>${localStorageShim}`)
          .replace("</body>", `${strategyBootstrap}${safetyShim}${touchNumberFieldsShim}</body>`)
          .replace("<title>Automate Your Trades | Deriv Bot</title>", "<title>Deriv Blockly Editor | Trade Scheme FX</title>");
      }
      if (output !== input) await writeFile(target, output);
    }
  }
};

await rewriteReferences(destination);

// The vendor's index filename is hashed before the Trade Scheme rewrites are
// applied. If we keep that upstream filename, a CDN can serve the earlier,
// unmodified bytes under the same immutable asset URL. Give the final emitted
// entry bundle a digest based on its actual rewritten contents and update the
// HTML entrypoint to force clients and edge caches onto the corrected bundle.
const htmlPath = path.join(destination, "index.html");
let html = await readFile(htmlPath, "utf8");
const entryMatch = html.match(/src="([^\"]*\/static\/js\/(index(?:\.[\w-]+)?\.js))"/);
if (!entryMatch) throw new Error("Deriv editor entry script is missing from index.html");
const oldEntryPath = path.join(destination, "static/js", entryMatch[2]);
const entryContents = await readFile(oldEntryPath);
const digest = createHash("sha256").update(entryContents).digest("hex").slice(0, 12);
const newEntryName = `index.${digest}.js`;
const newEntryPath = path.join(path.dirname(oldEntryPath), newEntryName);
await rename(oldEntryPath, newEntryPath);
html = html.replaceAll(entryMatch[2], newEntryName);
await writeFile(htmlPath, html);
console.log("Prepared the pinned Deriv Blockly editor in public/native-deriv with broker networking disabled by frame policy.");
