import { API_BASE_URL } from "./apiBase.js";

export async function saveCompetitionInApi(token, leagueId, payload, competitionId = "") {
  const response = await fetch(`${API_BASE_URL}/leagues/${encodeURIComponent(leagueId)}/competitions${competitionId ? `/${encodeURIComponent(competitionId)}` : ""}`, {
    method: competitionId ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "No se pudo guardar el torneo.");
  return result;
}

export function mergeCompetitionResult(store, leagueId, result) {
  const incomingPlayers = result.players || [];
  const incomingPlayerIds = new Set(incomingPlayers.map((player) => player.id));
  const incomingTeamIds = new Set(result.teams.map((team) => team.id));
  return { ...store, leagues: store.leagues.map((league) => league.id !== leagueId ? league : {
    ...league, currentCompetitionId: result.currentCompetitionId,
    competitions: [...league.competitions.filter((item) => item.id !== result.competition.id), result.competition],
    players: [...league.players.filter((player) => !incomingPlayerIds.has(player.id)), ...incomingPlayers],
    teams: [...league.teams.filter((team) => !incomingTeamIds.has(team.id)), ...result.teams]
  }) };
}

export async function importCompetitionPlayersInApi(token, leagueId, competitionId, assignments) {
  const response = await fetch(`${API_BASE_URL}/leagues/${encodeURIComponent(leagueId)}/competitions/${encodeURIComponent(competitionId)}/players/import`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ assignments })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "No se pudieron inscribir los jugadores.");
  return result;
}
