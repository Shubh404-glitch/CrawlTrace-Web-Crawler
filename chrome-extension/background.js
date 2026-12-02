const API = "http://127.0.0.1:8000";
const openedJobs = new Set();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CRAWLTRACE_GET_STATE") {
    fetch(`${API}/api/overlay/state`)
      .then(r => r.json())
      .then(async state => {
        // When the dashboard starts a session, open the target in a separate tab.
        const senderUrl = sender.tab?.url || "";
        if (state.active && state.job_id && !openedJobs.has(state.job_id) &&
            (senderUrl.startsWith(API) || senderUrl.startsWith("http://localhost:8000"))) {
          openedJobs.add(state.job_id);
          await chrome.tabs.create({url: state.target_url, active: true});
        }
        if (!state.active && state.job_id) openedJobs.delete(state.job_id);
        sendResponse(state);
      })
      .catch(() => sendResponse({active: false, error: "CrawlTrace API unavailable"}));
    return true;
  }
  if (message?.type === "CRAWLTRACE_RECORD") {
    fetch(`${API}/api/overlay/event`, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(message.event)
    }).then(r => sendResponse({ok: r.ok})).catch(() => sendResponse({ok: false}));
    return true;
  }
});
