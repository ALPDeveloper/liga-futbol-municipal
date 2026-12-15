import { API_BASE_URL } from "./apiBase.js";

export async function createTeamInApi(token, leagueId, payload) {
  const response = await fetch(`${API_BASE_URL}/leagues/${encodeURIComponent(leagueId)}/teams`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "No se pudo guardar el equipo.");
  return result;
}
