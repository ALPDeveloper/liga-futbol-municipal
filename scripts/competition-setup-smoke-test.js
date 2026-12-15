import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ligatec-tournaments-"));
const serveForBrowser = process.argv.includes("--serve");
const port = serveForBrowser ? Number(process.env.QA_PORT || 3243) : await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const address = probe.address(); probe.close(() => resolve(address.port)); });
});
const apiBase = `http://127.0.0.1:${port}/api`;
Object.assign(process.env, { DATABASE_PROVIDER: "sqlite", DATABASE_URL: "", DB_PATH: path.join(temp, "test.sqlite"), SEED_DEMO_DATA: "false", SEED_DEMO_USERS: "false", API_PORT: String(port), API_HOST: "127.0.0.1", CORS_ORIGIN: "*", SERVE_STATIC: "false" });
if (serveForBrowser) process.env.SERVE_STATIC = "true";
const { initializeData, importStoreData, getStoreData, createUserData, createRefereeProfileData, createMatchData } = await import("../server/dataLayer.js");
const { db } = await import("../server/database.js");
const { hashPassword } = await import("../server/password.js");
const { normalizeStore, scopeLeagueToCompetition, calculateStandings, calculateYellowCardDiscipline, calculatePlayerAppearanceEligibility } = await import("../src/lib/domain.js");
const { getCompetitionRules, normalizeCompetitionRules, footballRules } = await import("../src/lib/competitionRules.js");
const { mergeCompetitionResult } = await import("../src/lib/competitionApi.js");

const league = { id: "setup-league", name: "Liga Prueba", city: "Prueba", season: "2026", status: "active", currentCompetitionId: "old", identity: {}, rules: { yellowSuspensionLimit: 3 },
  competitions: [{ id: "old", name: "Original", season: "2026", status: "active" }, { id: "other", name: "Otro", season: "2026", status: "active" }],
  teams: [{ id: "a", competitionId: "old", name: "Equipo A", status: "active", colors: "AZUL" }, { id: "b", competitionId: "old", name: "Equipo B", status: "withdrawn" }, { id: "c", competitionId: "other", name: "Equipo C", status: "active" }],
  players: [{ id: "p", competitionId: "old", teamId: "a", name: "Jugador Original", number: 10, position: "DELANTERO", status: "active" }],
  matches: [{ id: "m", competitionId: "old", homeTeamId: "a", awayTeamId: "b", round: 1, date: "2026-01-01", time: "10:00", status: "finished", homeGoals: 2, awayGoals: 0, events: [{ playerId: "p", teamId: "a", type: "yellow", minute: 1 }] }] };
await initializeData();
await importStoreData(normalizeStore({ leagues: [league, { ...league, id: "foreign", currentCompetitionId: "foreign-c", competitions: [{ id: "foreign-c", name: "Ajeno", season: "2026" }], teams: [], players: [], matches: [] }] }));
// Simulate an existing installation, then run the additive migration twice.
for (const column of ["football_format", "rules_json", "source_competition_id", "creation_key"]) db.exec(`ALTER TABLE competitions DROP COLUMN ${column}`);
await initializeData();
await initializeData();
assert.equal(db.prepare("SELECT name FROM competitions WHERE id='old'").get().name, "ORIGINAL");
for (const [role, id] of [["league_admin", "admin"], ["referee", "referee"], ["admin_limited", "limited"]]) await createUserData({ id, leagueId: league.id, name: id, email: `${id}@setup.test`, role, status: "active", passwordHash: hashPassword("Tournaments123!") });
const server = spawn(process.execPath, ["server/index.js"], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
let serverOutput = "";
server.stderr.on("data", (chunk) => { serverOutput += chunk; });
async function api(route, { token, body, method = "GET", status = 200 } = {}) {
  const response = await fetch(`${apiBase}${route}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`);
  return data;
}
const fresh = (overrides = {}) => ({ id: `competition-${crypto.randomUUID()}`, name: "Nueva edición", season: "2027", footballFormat: "football7", status: "hidden", ...overrides });
try {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { await api("/health"); break; } catch (error) { if (attempt === 79) throw new Error(serverOutput || error.message); await new Promise((resolve) => setTimeout(resolve, 125)); }
  }
  const token = (await api("/auth/login", { method: "POST", body: { email: "admin@setup.test", password: "Tournaments123!" } })).token;
  const route = `/leagues/${league.id}/competitions`;
  await api(route, { method: "POST", body: fresh(), status: 401 });
  for (const id of ["referee", "limited"]) {
    const limitedToken = (await api("/auth/login", { method: "POST", body: { email: `${id}@setup.test`, password: "Tournaments123!" } })).token;
    await api(route, { method: "POST", body: fresh(), token: limitedToken, status: 403 });
  }
  await api("/leagues/foreign/competitions", { method: "POST", body: fresh(), token, status: 403 });
  const before = (await getStoreData()).leagues.find((item) => item.id === league.id);
  const empty = await api(route, { method: "POST", token, body: fresh(), status: 201 });
  assert.equal(empty.competition.footballFormat, "football7");
  assert.equal(empty.competition.rules.periodMinutes, 25);
  assert.equal(empty.competition.rules.yellowSuspensionLimit, 3);
  assert.equal(empty.currentCompetitionId, "old");
  assert.deepEqual(empty.teams, []);
  const copyPayload = fresh({ sourceCompetitionId: "old", teamIds: ["a", "b"], makeCurrent: true, rules: { winPoints: 4, yellowSuspensionLimit: 1, minimumPlayoffAppearances: 2, forfeitGoalsFor: 5, playoffTieBreaker: "penalties" } });
  const concurrent = await Promise.all([201, 200].map(() => fetch(`${apiBase}${route}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(copyPayload) })));
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 201]);
  const copy = await concurrent[0].json();
  assert.equal(copy.teams.length, 2);
  assert.ok(copy.teams.every((team) => !["a", "b"].includes(team.id) && team.status === "active" && team.competitionId === copy.competition.id));
  assert.equal(copy.currentCompetitionId, copy.competition.id);
  const retry = await api(route, { method: "POST", token, body: copyPayload });
  assert.deepEqual(retry.teams.map((team) => team.id).sort(), copy.teams.map((team) => team.id).sort());
  await api(route, { method: "POST", token, body: { ...copyPayload, name: "Otro nombre" }, status: 409 });
  for (const invalid of [fresh({ sourceCompetitionId: "old", teamIds: ["c"] }), fresh({ sourceCompetitionId: "foreign-c", teamIds: ["a"] }), fresh({ rules: { periodMinutes: 0 } }), fresh({ rules: { winPoints: [] } }), fresh({ rules: { drawPoints: " " } }), fresh({ rules: { minPlayers: 8 } }), fresh({ rules: { unknown: 3 } }), fresh({ startsAt: "2027-02-30" }), fresh({ startsAt: "2027-12-01", endsAt: "2027-01-01" }), fresh({ footballFormat: "invalid" }), fresh({ teamIds: ["a"] }), fresh({ sourceCompetitionId: "old", teamIds: ["a", "a"] })]) {
    await api(route, { method: "POST", token, body: invalid, status: 400 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM competitions WHERE id=?").get(invalid.id).n, 0);
  }
  await api(`${route}/old`, { method: "PATCH", token, body: fresh(), status: 409 });
  const edited = await api(`${route}/${empty.competition.id}`, { method: "PATCH", token, body: { ...empty.competition, name: "EDITADO", rules: { ...empty.competition.rules, periodMinutes: 20 }, makeCurrent: false } });
  assert.equal(edited.competition.rules.periodMinutes, 20);
  assert.equal(db.prepare("SELECT rules_json FROM competitions WHERE id=?").get(empty.competition.id).rules_json.includes('"periodMinutes":20'), true);
  const after = (await getStoreData()).leagues.find((item) => item.id === league.id);
  assert.deepEqual(after.players, before.players);
  assert.deepEqual(after.matches, before.matches);
  assert.deepEqual(after.teams.filter((team) => ["a", "b", "c"].includes(team.id)), before.teams);
  assert.equal(after.teams.length, 5);
  assert.equal(scopeLeagueToCompetition(after, empty.competition.id).matches.length, 0);
  assert.equal(scopeLeagueToCompetition(after, copy.competition.id).players.length, 0);
  const merged = mergeCompetitionResult({ leagues: [before] }, league.id, copy);
  assert.equal(merged.leagues[0].teams.length, 5);
  assert.equal(mergeCompetitionResult(merged, league.id, copy).leagues[0].teams.length, 5);
  const publicStore = await api("/store");
  const visible = publicStore.leagues.find((item) => item.id === league.id);
  // Public projection must retain tournament rules for published tournaments.
  assert.ok(visible);
  const roundtrip = await getStoreData();
  await importStoreData(roundtrip);
  const restored = (await getStoreData()).leagues.find((item) => item.id === league.id);
  assert.deepEqual(restored.competitions, roundtrip.leagues.find((item) => item.id === league.id).competitions);
  await api(route, { method: "POST", token, body: copyPayload });
  const scoped = scopeLeagueToCompetition({ ...restored, rules: { ...restored.rules, yellowSuspensionLimit: 12 } }, copy.competition.id);
  assert.equal(scoped.rules.yellowSuspensionLimit, 1);
  assert.equal(getCompetitionRules(scoped, "old").yellowSuspensionLimit, 12);
  assert.equal(getCompetitionRules(restored, "old").periodMinutes, 45);

  const domainLeague = normalizeStore({ leagues: [{ ...league, competitions: [{ ...league.competitions[0], rules: { winPoints: 4, yellowSuspensionLimit: 1, minimumPlayoffAppearances: 2 } }, league.competitions[1]] }] }).leagues[0];
  assert.equal(calculateStandings(domainLeague).find((row) => row.team.id === "a").points, 4);
  assert.equal(calculateYellowCardDiscipline(domainLeague)[0].status, "suspended");
  assert.equal(calculatePlayerAppearanceEligibility(domainLeague).get("p").required, 2);
  assert.equal(normalizeCompetitionRules(footballRules(), { strict: true }).restartDistance, 9.15);
  assert.ok(db.prepare("EXPLAIN QUERY PLAN SELECT * FROM teams WHERE league_id=? AND competition_id=?").all(league.id, "old").some((row) => row.detail.includes("idx_teams_competition_setup")));
  // The database must roll back the new tournament if team insertion fails.
  const rollbackPayload = fresh({ sourceCompetitionId: "old", teamIds: ["a"] });
  db.exec("CREATE TRIGGER fail_copy_for_test BEFORE INSERT ON teams WHEN NEW.id <> 'a' AND NEW.name = 'EQUIPO A' BEGIN SELECT RAISE(ABORT, 'forced copy failure'); END");
  try {
    await api(route, { method: "POST", token, body: rollbackPayload, status: 500 });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM competitions WHERE id=?").get(rollbackPayload.id).n, 0);
  } finally { db.exec("DROP TRIGGER fail_copy_for_test"); }
  const nextEdition = await api(route, { method: "POST", token, body: fresh({ sourceCompetitionId: copy.competition.id, teamIds: [copy.teams[0].id] }), status: 201 });
  assert.equal(nextEdition.competition.rules.winPoints, 4);
  assert.equal(nextEdition.competition.rules.playoffTieBreaker, "penalties");

  await createRefereeProfileData({ userId: "referee", municipality: "Prueba" });
  await createMatchData({ leagueId: league.id, match: { id: "football7-match", competitionId: copy.competition.id, homeTeamId: copy.teams[0].id, awayTeamId: copy.teams[1].id, round: 1, date: "2027-01-01", time: "10:00", venue: "Cancha 7", status: "scheduled", workflowStatus: "scheduled", centralRefereeUserId: "referee", events: [] } });
  const refereeToken = (await api("/auth/login", { method: "POST", body: { email: "referee@setup.test", password: "Tournaments123!" } })).token;
  const portal = await api("/referee-portal/me", { token: refereeToken });
  const refereeMatch = [...portal.pendingMatches, ...portal.history].find((match) => match.id === "football7-match");
  assert.equal(refereeMatch.competitionRules.periodMinutes, 25);
  assert.equal(refereeMatch.competitionRules.playersOnField, 7);
  assert.match(refereeMatch.ruleSummary, /2 × 25 min/);
  const resolvedStore = await api("/matches/football7-match/walkover", { token, method: "POST", body: { winnerTeamId: copy.teams[0].id } });
  const resolvedMatch = resolvedStore.leagues.find((item) => item.id === league.id).matches.find((match) => match.id === "football7-match");
  assert.equal(resolvedMatch.homeGoals, 5);
  assert.equal(resolvedMatch.awayGoals, 0);
  const { getPlayoffMatchWinnerTeamId, getPlayoffPhaseStatus } = await import("../src/lib/playoffs.js");
  const penaltiesMatch = { ...resolvedMatch, status: "finished", stage: "playoff", playoffRound: "Semifinal", homeGoals: 1, awayGoals: 1, extraTimeHomeGoals: 2, extraTimeAwayGoals: 0, penaltyHomeGoals: 1, penaltyAwayGoals: 3 };
  const rulesLeague = { ...restored, matches: [penaltiesMatch] };
  assert.equal(getPlayoffMatchWinnerTeamId(penaltiesMatch, { league: rulesLeague }), penaltiesMatch.awayTeamId);
  assert.equal(getPlayoffPhaseStatus(rulesLeague, copy.competition.id, "Semifinal").winners[0].winnerTeamId, penaltiesMatch.awayTeamId);
  await api(`${route}/${copy.competition.id}`, { method: "PATCH", token, body: { ...copy.competition, status: "active", makeCurrent: true } });
  const publicRules = (await api("/store")).leagues.find((item) => item.id === league.id).competitions.find((item) => item.id === copy.competition.id).rules;
  assert.equal(publicRules.periodMinutes, 25);
  assert.equal(publicRules.forfeitGoalsFor, 5);
  // Re-enrollments are independent records, preserving previous matches and roster.
  const rosterPayload = fresh({ name: "Con plantillas", sourceCompetitionId: "old", teamIds: ["a", "b"], copyPlayers: true });
  const rosterCopy = await api(route, { method: "POST", token, body: rosterPayload, status: 201 });
  assert.equal(rosterCopy.players.length, 1);
  assert.notEqual(rosterCopy.players[0].id, "p");
  assert.equal(rosterCopy.players[0].teamId, rosterCopy.teams.find((team) => team.name === "EQUIPO A").id);
  assert.equal(rosterCopy.players[0].competitionId, rosterCopy.competition.id);
  assert.deepEqual((await api(route, { method: "POST", token, body: rosterPayload })).players, rosterCopy.players);
  const mergedRoster = mergeCompetitionResult(mergeCompetitionResult(roundtrip, league.id, rosterCopy), league.id, rosterCopy);
  assert.equal(mergedRoster.leagues.find((item) => item.id === league.id).players.filter((player) => player.id === rosterCopy.players[0].id).length, 1);
  const importRoute = `${route}/${copy.competition.id}/players/import`;
  const assignments = [{ playerId: "p", teamId: copy.teams.find((team) => team.name === "EQUIPO B").id }];
  await api(importRoute, { method: "POST", body: { assignments }, status: 401 });
  await api(importRoute, { method: "POST", token: refereeToken, body: { assignments }, status: 403 });
  const imports = await Promise.all([1, 2].map(() => api(importRoute, { method: "POST", token, body: { assignments } })));
  assert.deepEqual(imports[0].players, imports[1].players);
  assert.equal(imports[0].players[0].teamId, assignments[0].teamId);
  assert.equal(db.prepare("SELECT count(*) AS n FROM players WHERE competition_id=?").get(copy.competition.id).n, 1);
  for (const invalidAssignments of [[], [{ playerId: "missing", teamId: assignments[0].teamId }], [{ playerId: "p", teamId: "a" }], [...assignments, ...assignments]]) {
    await api(importRoute, { method: "POST", token, body: { assignments: invalidAssignments }, status: 400 });
  }
  await api(importRoute, { method: "POST", token, body: { assignments: [{ playerId: "p", teamId: copy.teams.find((team) => team.id !== assignments[0].teamId).id }] }, status: 409 });
  await api(`/leagues/foreign/competitions/foreign-c/players/import`, { method: "POST", token, body: { assignments }, status: 403 });
  await api(`/leagues/${league.id}/players`, { method: "POST", token, body: { name: "Jugador Original", teamId: nextEdition.teams[0].id, competitionId: nextEdition.competition.id }, status: 201 });
  await api(`/leagues/${league.id}/players`, { method: "POST", token, body: { name: "Jugador Original", teamId: nextEdition.teams[0].id, competitionId: nextEdition.competition.id }, status: 409 });
  await api(`/leagues/${league.id}/players`, { method: "POST", token, body: { name: "Nombre Invalido", teamId: "a", competitionId: nextEdition.competition.id }, status: 400 });
  const beforeFailedCopy = db.prepare("SELECT count(*) AS n FROM teams").get().n;
  const failedRoster = fresh({ sourceCompetitionId: "old", teamIds: ["a"], copyPlayers: true });
  db.exec("CREATE TRIGGER fail_roster_for_test BEFORE INSERT ON players BEGIN SELECT RAISE(ABORT, 'forced roster failure'); END");
  try {
    await api(route, { method: "POST", token, body: failedRoster, status: 500 });
    assert.equal(db.prepare("SELECT count(*) AS n FROM competitions WHERE id=?").get(failedRoster.id).n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM teams").get().n, beforeFailedCopy);
  } finally { db.exec("DROP TRIGGER fail_roster_for_test"); }
  const teamRoute = `/leagues/${league.id}/teams`;
  const teamPayload = { id: `team-${crypto.randomUUID()}`, competitionId: 'old', name: 'Alta directa', colors: '#123456' };
  await api(teamRoute, { method: 'POST', body: teamPayload, status: 401 });
  await api(teamRoute, { method: 'POST', token: refereeToken, body: teamPayload, status: 403 });
  await api('/leagues/foreign/teams', { method: 'POST', token, body: teamPayload, status: 403 });
  await api(teamRoute, { method: 'POST', token, body: { ...teamPayload, competitionId: 'foreign-c' }, status: 400 });
  await api(teamRoute, { method: 'POST', token, body: { ...teamPayload, logoUrl: 'javascript:alert(1)' }, status: 400 });
  const teamResponses = await Promise.all([1,2].map(() => fetch(`${apiBase}${teamRoute}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(teamPayload) })));
  assert.deepEqual(teamResponses.map(r => r.status).sort(), [200,201]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM teams WHERE id=?').get(teamPayload.id).n, 1);
  await api(teamRoute, { method: 'POST', token, body: { ...teamPayload, name: 'Diferente' }, status: 409 });
  const finalStore = await getStoreData();
  const finalLeague = finalStore.leagues.find((item) => item.id === league.id);
  assert.deepEqual(finalLeague.players.find((player) => player.id === "p"), before.players[0]);
  assert.deepEqual(finalLeague.matches.find((match) => match.id === "m"), before.matches[0]);
  await importStoreData(finalStore);
  assert.deepEqual((await getStoreData()).leagues.find((item) => item.id === league.id).players, finalLeague.players);
  assert.ok(db.prepare("EXPLAIN QUERY PLAN SELECT * FROM players WHERE league_id=? AND competition_id=?").all(league.id, "old").some((row) => row.detail.includes("idx_players_competition_setup")));
  console.log("Player re-enrollment: optional roster copy, different destination team, concurrent retries, duplicate scope, permissions, rollback and history OK.");
  console.log("Tournament setup: empty/copy, retries, permissions, validation, history, rules, roundtrip and indexed queries OK.");
} finally {
  if (serveForBrowser) {
    console.log(`Browser QA: http://127.0.0.1:${port} — admin@setup.test / Tournaments123! (isolated temporary database)`);
  } else {
    server.kill("SIGTERM");
    if (server.exitCode === null) await new Promise((resolve) => server.once("exit", resolve));
    db.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
