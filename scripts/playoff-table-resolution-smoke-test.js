import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeStore, calculateStandings } from "../src/lib/domain.js";
import { saveMatchSheet } from "../src/lib/actions.js";
import { getPlayoffMatchupWinnerTeamId, getPlayoffPhaseStatus, getPlayoffSheetContext } from "../src/lib/playoffs.js";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ligatec-table-resolution-"));
Object.assign(process.env, {
  API_PORT: "3227", API_HOST: "127.0.0.1", CORS_ORIGIN: "*", DATABASE_PROVIDER: "sqlite",
  DB_PATH: path.join(tempDir, "test.sqlite"), SEED_DEMO_DATA: "false", SEED_DEMO_USERS: "false", SERVE_STATIC: "false"
});
const { initializeData, importStoreData, createUserData, createUserAccessData, createRefereeProfileData, getStoreData } = await import("../server/dataLayer.js");
const { hashPassword } = await import("../server/password.js");
const playoff = (id, extra = {}) => ({
  id, competitionId: "c", homeTeamId: "home", awayTeamId: "away", stage: "playoff",
  round: 0, time: "10:00", venue: "QA", playoffRound: "FINAL", playoffLeg: "", status: "scheduled", date: "2026-10-19", events: [], ...extra
});
const store = normalizeStore({ currentLeagueId: "l", leagues: [{
  id: "l", name: "Tabla QA", city: "QA", season: "2026", currentCompetitionId: "c", status: "active",
  competitions: [{ id: "c", name: "Primera", status: "active" }, { id: "other", name: "Otra", status: "active" }],
  rules: { playoffTieBreaker: "extra_time_penalties", playoffFinalTieBreaker: "extra_time_penalties" },
  teams: [
    { id: "home", name: "Local", competitionId: "c", status: "active" },
    { id: "away", name: "Visitante", competitionId: "c", status: "active" },
    { id: "foreign", name: "Otra categoria", competitionId: "other", status: "active" }
  ], players: [], matches: [
    playoff("regular", { stage: "regular", playoffRound: "", status: "finished", homeGoals: 0, awayGoals: 2 }),
    playoff("admin"), playoff("referee", { playoffRound: "CUARTOS DE FINAL" }), playoff("live", { playoffRound: "8VOS DE FINAL" }),
    playoff("ida", { playoffRound: "SEMIFINAL", playoffLeg: "IDA", status: "finished", homeGoals: 0, awayGoals: 0 }),
    playoff("vuelta", { playoffRound: "SEMIFINAL", playoffLeg: "VUELTA", homeTeamId: "away", awayTeamId: "home" })
  ]
}] });
const sheet = { homeGoals: 0, awayGoals: 0, events: [], resolutionType: "higher_seed" };
const league = store.leagues[0];
const save = (matchId, overrides = {}, source = store) => saveMatchSheet(source, "l", { ...sheet, matchId, ...overrides });
const updated = save("admin").leagues[0];
assert.equal(getPlayoffMatchupWinnerTeamId([updated.matches.find(m => m.id === "admin")], { league: updated }), "away");
assert.deepEqual(calculateStandings(updated), calculateStandings(league), "El desempate no cambia puntos ni goles de la tabla regular");
assert.throws(() => save("regular"), /solo aplica en liguilla/);
assert.throws(() => save("ida"), /juego unico/);
assert.throws(() => save("admin", { homeGoals: 1 }), /debe estar empatado/);
assert.throws(() => save("admin", { penaltyHomeGoals: 4, penaltyAwayGoals: 3 }), /no se combina/);
assert.throws(() => save("admin", { events: [{ type: "goal", period: "extra_time" }] }), /no se combina/);
assert.throws(() => save("admin", { status: "walkover" }), /default/);
const missingTeam = structuredClone(store);
missingTeam.leagues[0].teams = missingTeam.leagues[0].teams.filter(t => t.id !== "away");
assert.throws(() => save("admin", {}, missingTeam), /posicion de ambos/);
const incomplete = structuredClone(store);
incomplete.leagues[0].matches.find(m => m.id === "ida").status = "scheduled";
assert.throws(() => save("vuelta", {}, incomplete), /resultado del partido de ida/);
const twoLegs = save("vuelta").leagues[0];
assert.equal(getPlayoffPhaseStatus(twoLegs, "c", "SEMIFINAL").winners[0].winnerTeamId, "away");
assert.equal(getPlayoffSheetContext(league, league.matches.find(m => m.id === "admin")).awayPosition, 1);
const rulesLeague = { ...league, rules: { playoffFinalTieBreaker: "higher_seed" } };
assert.equal(getPlayoffMatchupWinnerTeamId([playoff("x", { status: "finished", homeGoals: 0, awayGoals: 0 })], { league: rulesLeague }), "away");
assert.equal(getPlayoffMatchupWinnerTeamId([playoff("x", { status: "finished", homeGoals: null, awayGoals: null })], { league: rulesLeague }), "");

await initializeData();
await importStoreData(store);
for (const role of ["league_admin", "referee"]) {
  await createUserData({ id: role, leagueId: "l", name: role, email: `${role}@ligatec.test`, role, status: "active", passwordHash: hashPassword("TableTest123!") });
  await createUserAccessData({ id: `access-${role}`, userId: role, leagueId: "l", role, permissions: [], status: "active" });
}
await createRefereeProfileData({ userId: "referee", municipality: "QA" });
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = spawn(process.execPath, ["server/index.js"], { cwd: repoRoot, env: process.env, stdio: ["ignore", "ignore", "pipe"] });
server.stderr.on("data", chunk => process.stderr.write(chunk));
async function api(route, token = "", body, method = "POST") {
  const response = await fetch(`http://127.0.0.1:3227/api${route}`, {
    method: body === undefined ? "GET" : method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json();
  assert.equal(response.ok, true, `${route}: ${JSON.stringify(result)}`);
  return result;
}
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try { await api("/health"); ready = true; break; } catch { await new Promise(r => setTimeout(r, 250)); }
  }
  assert.ok(ready, "El servidor debe iniciar");
  const admin = (await api("/auth/login", "", { email: "league_admin@ligatec.test", password: "TableTest123!" })).token;
  const referee = (await api("/auth/login", "", { email: "referee@ligatec.test", password: "TableTest123!" })).token;
  await api("/leagues/l/matches/admin/sheet", admin, sheet);
  const portal = await api("/referee-portal/me", referee);
  const match = portal.pendingMatches.find(m => m.id === "referee");
  assert.equal(match.playoffContext.higherSeedTeamId, "away");
  assert.equal(match.playoffContext.homePosition, 2);
  for (const id of ["referee", "live"]) await api(`/referee-portal/matches/${id}/assign`, referee, { crewMode: "solo", role: "central" });
  await api("/referee-portal/matches/referee/sheet", referee, { ...sheet, captureMode: "manual" });
  await api("/referee-portal/matches/live/finish-match", referee, {
    homeGoals: 0, awayGoals: 0, captureMode: "live", metadata: sheet,
    reportPayload: { ...sheet, homeTeamId: "home", awayTeamId: "away", extraTimeEnabled: false, penaltiesEnabled: false }
  });
  const report = await api("/referee-portal/matches/live/report", referee);
  assert.equal(report.report.payload.resolutionType, "higher_seed");
  await api("/referee-portal/matches/live/report/finalize", referee, {});
  for (const source of [await getStoreData(), await api("/store")]) {
    const savedLeague = source.leagues.find(l => l.id === "l");
    for (const id of ["admin", "referee", "live"]) {
      const saved = savedLeague.matches.find(m => m.id === id);
      assert.equal(saved.status, "finished");
      assert.equal(saved.resolutionType, "higher_seed");
      assert.match(saved.resolutionNote, /VISITANTE.*MEJOR POSICION/);
      assert.equal(saved.homeGoals, 0);
      assert.equal(saved.awayGoals, 0);
      assert.equal(getPlayoffMatchupWinnerTeamId([saved], { league: savedLeague }), "away");
    }
  }
  console.log("Desempate por tabla OK: admin, arbitro manual, acta en vivo, persistencia y cuadro publico");
} finally {
  server.kill("SIGTERM");
  if (server.exitCode === null) await new Promise(resolve => server.once("exit", resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
}
