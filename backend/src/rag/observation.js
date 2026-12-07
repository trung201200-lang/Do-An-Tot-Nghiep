// Internal dependency injection only. No HTTP/debug endpoint or global switch.
// Observers receive copies; failures or mutations must not change RAG behavior.
function observe(sink, event, value) {
  if (typeof sink !== 'function') return;
  try {
    const pending = sink(event, structuredClone(value));
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch { /* Observation is never part of the business decision. */ }
}
module.exports = { observe };
