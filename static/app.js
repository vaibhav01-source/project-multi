(() => {
  const $ = (id) => document.getElementById(id);

  const form = $("form");
  const topicInput = $("topic");
  const runBtn = $("run");
  const statusEl = $("status");
  const stepEls = [...document.querySelectorAll("#steps li")];
  const copyBtn = $("copy");
  const downloadBtn = $("download");

  const STEP_LABELS = {
    search: "Searching for sources",
    read: "Reading the best page",
    write: "Writing the report",
    review: "Critic is reviewing",
  };

  let source = null;
  let finished = false;
  let timer = null;
  let startedAt = 0;
  let reportMarkdown = "";

  /* ---------- helpers ---------- */
  function renderMarkdown(el, text) {
    const html = marked.parse(String(text || ""));
    el.innerHTML = DOMPurify.sanitize(html);
    el.querySelectorAll("a").forEach((a) => {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    });
  }

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg;
    statusEl.classList.toggle("error", isError);
  }

  function setStep(step, status) {
    const li = stepEls.find((el) => el.dataset.step === step);
    if (li) li.dataset.status = status;
  }

  function resetUI() {
    stepEls.forEach((li) => (li.dataset.status = "pending"));
    reportMarkdown = "";
    $("report").hidden = true;
    $("report").innerHTML = "";
    $("empty").hidden = false;
    $("review").hidden = true;
    $("review").innerHTML = "";
    $("review-empty").hidden = false;
    $("search-box").hidden = true;
    $("read-box").hidden = true;
    $("search-out").innerHTML = "";
    $("read-out").innerHTML = "";
    $("sources-empty").hidden = false;
    copyBtn.disabled = true;
    downloadBtn.disabled = true;
    setStatus("");
  }

  function startTimer(label) {
    stopTimer();
    startedAt = Date.now();
    const tick = () => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setStatus(`${label} (${s}s)`);
    };
    tick();
    timer = setInterval(tick, 1000);
  }
  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function setRunning(isRunning) {
    runBtn.disabled = isRunning;
    runBtn.textContent = isRunning ? "Running…" : "Run research";
  }

  /* ---------- stream handlers ---------- */
  function onStep(data) {
    setStep(data.step, data.status);

    if (data.status === "running") {
      startTimer(STEP_LABELS[data.step] || "Working");
      return;
    }

    // status === "done"
    switch (data.step) {
      case "search":
        $("search-box").hidden = false;
        $("sources-empty").hidden = true;
        renderMarkdown($("search-out"), data.content);
        break;
      case "read":
        $("read-box").hidden = false;
        renderMarkdown($("read-out"), data.content);
        break;
      case "write":
        reportMarkdown = data.content || "";
        $("empty").hidden = true;
        $("report").hidden = false;
        renderMarkdown($("report"), reportMarkdown);
        copyBtn.disabled = false;
        downloadBtn.disabled = false;
        selectTab("report");
        break;
      case "review":
        $("review-empty").hidden = true;
        $("review").hidden = false;
        renderMarkdown($("review"), data.content);
        break;
    }
  }

  function finish() {
    finished = true;
    stopTimer();
    if (source) source.close();
    source = null;
    setRunning(false);
  }

  function onComplete() {
    const s = Math.round((Date.now() - startedAt) / 1000);
    finish();
    setStatus("Done. Report and critic review are ready.");
  }

  function onError(data) {
    if (data && data.step) setStep(data.step, "error");
    finish();
    setStatus(data && data.message ? data.message : "Something went wrong. Try again.", true);
  }

  /* ---------- run ---------- */
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const topic = topicInput.value.trim();
    if (!topic) {
      setStatus("Enter a topic first.", true);
      topicInput.focus();
      return;
    }
    if (source) source.close();

    resetUI();
    finished = false;
    setRunning(true);
    startTimer("Starting");

    source = new EventSource(`/api/research?topic=${encodeURIComponent(topic)}`);
    source.addEventListener("step", (ev) => onStep(JSON.parse(ev.data)));
    source.addEventListener("complete", onComplete);
    source.addEventListener("error", (ev) => {
      // Server-sent "error" events carry JSON; connection errors do not.
      if (ev.data) {
        onError(JSON.parse(ev.data));
      } else if (!finished) {
        onError({ message: "Lost connection to the server. Check that it is running, then try again." });
      }
    });
  });

  topicInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) form.requestSubmit();
  });

  /* ---------- tabs ---------- */
  const tabs = [...document.querySelectorAll('[role="tab"]')];

  function selectTab(name) {
    tabs.forEach((t) => {
      const on = t.id === `tab-${name}`;
      t.setAttribute("aria-selected", on);
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    });
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(t.id.replace("tab-", "")));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const next = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
      next.focus();
      selectTab(next.id.replace("tab-", ""));
    });
  });

  /* ---------- copy / download ---------- */
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(reportMarkdown);
      copyBtn.textContent = "Copied";
    } catch {
      copyBtn.textContent = "Copy failed";
    }
    setTimeout(() => (copyBtn.textContent = "Copy report"), 1500);
  });

  downloadBtn.addEventListener("click", () => {
    const blob = new Blob([reportMarkdown], { type: "text/markdown" });
    const a = document.createElement("a");
    const slug = topicInput.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
    a.href = URL.createObjectURL(blob);
    a.download = `${slug || "report"}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
})();