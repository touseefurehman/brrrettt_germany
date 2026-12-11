// Modellliste von DataForSEO (ai_optimization/chat_gpt/llm_responses/models) robust lesen.
// Feldnamen sind nicht garantiert: Websuche/Reasoning werden aus mehreren möglichen Feldern abgeleitet, sonst null (= unbekannt).

export function modelList(json) {
  const out = [];
  for (const task of json?.tasks ?? []) {
    for (const r of task?.result ?? []) {
      if (Array.isArray(r?.items)) out.push(...r.items);
      else if (r) out.push(r);
    }
  }
  return out.filter((m) => m && (m.model_name || m.name));
}

const pickBool = (m, keys) => {
  for (const k of keys) if (typeof m[k] === "boolean") return m[k];
  return null;
};

export function describeModel(m) {
  const name = m.model_name ?? m.name;
  return {
    name,
    webSearch: pickBool(m, ["web_search", "web_search_supported", "supports_web_search", "is_web_search_supported"]),
    forceWebSearch: pickBool(m, ["force_web_search", "force_web_search_supported", "supports_force_web_search"]),
    reasoning: pickBool(m, ["reasoning", "is_reasoning", "reasoning_model", "is_reasoning_model"]),
  };
}

export function findModel(json, name) {
  const m = modelList(json).find((x) => (x.model_name ?? x.name) === name);
  return m ? { exists: true, ...describeModel(m) } : { exists: false, name };
}
