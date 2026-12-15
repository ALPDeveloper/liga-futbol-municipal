// Optional integration check against PostgreSQL compiled to WASM (PGlite).
// Install it outside the application and set PGLITE_MODULE_PATH; no production
// connection is opened and no runtime dependency is added to LIGATEC.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

if (!process.env.PGLITE_MODULE_PATH) throw new Error("Set PGLITE_MODULE_PATH to the installed @electric-sql/pglite/dist/index.js file.");
const { PGlite } = await import(pathToFileURL(path.resolve(process.env.PGLITE_MODULE_PATH)).href);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ligatec-pg-check-"));
Object.assign(process.env, { DATABASE_PROVIDER: "postgres", DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused", DB_PATH: path.join(temp, "unused.sqlite"), SEED_DEMO_DATA: "false", SEED_DEMO_USERS: "false" });
const pg = new PGlite();
const { postgresPool, initializePostgresDatabase, getPostgresStore, importPostgresStore } = await import("../server/postgresDatabase.js");
const { db } = await import("../server/database.js");
const { saveCompetitionData, importCompetitionPlayersData, createCompetitionTeamData } = await import("../server/competitionData.js");
// Execute the real production SQL on the embedded PostgreSQL engine.
const localQuery = (text, params) => pg.query(text, params);
postgresPool.query = localQuery;
postgresPool.connect = async () => ({ query: localQuery, release() {} });
try {
  await pg.exec(fs.readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8"));
  await pg.exec("INSERT INTO leagues(id,name,city,season,status,current_competition_id) VALUES ('l','LIGA','CIUDAD','2026','active','old'); INSERT INTO competitions(id,league_id,name,season) VALUES ('old','l','ORIGINAL','2026'); INSERT INTO league_rules(league_id) VALUES ('l'); INSERT INTO teams(id,league_id,competition_id,name) VALUES ('t','l','old','EQUIPO');");
  await pg.exec("INSERT INTO players(id,league_id,competition_id,team_id,name,number,photo_url,photo_authorized) VALUES ('p','l','old','t','JUGADOR ORIGINAL',10,'https://example.com/photo.jpg',true)");
  for (const column of ["football_format", "rules_json", "source_competition_id", "creation_key"]) await pg.exec(`ALTER TABLE competitions DROP COLUMN ${column}`);
  await initializePostgresDatabase();
  await initializePostgresDatabase();
  assert.equal((await pg.query("SELECT name FROM competitions WHERE id='old'")).rows[0].name, "ORIGINAL");
  const payload = { id: `competition-${crypto.randomUUID()}`, name: "Copa siete", season: "2027", footballFormat: "football7", sourceCompetitionId: "old", teamIds: ["t"], copyPlayers: true, makeCurrent: true, startsAt: "2027-01-01", rules: { periodMinutes: 22, winPoints: 4 } };
  const saved = await saveCompetitionData({ leagueId: "l", payload });
  assert.equal(saved.teams.length, 1);
  assert.equal(saved.players.length, 1);
  assert.equal(saved.players[0].photoAuthorized, true);
  const imported = await importCompetitionPlayersData({ leagueId: "l", competitionId: saved.competition.id, assignments: [{ playerId: "p", teamId: saved.teams[0].id }] });
  assert.deepEqual(imported.players, saved.players);
  const destination = await saveCompetitionData({ leagueId: "l", payload: { ...payload, id: `competition-${crypto.randomUUID()}`, copyPlayers: false } });
  const moved = await importCompetitionPlayersData({ leagueId: "l", competitionId: destination.competition.id, assignments: [{ playerId: "p", teamId: destination.teams[0].id }] });
  assert.equal(moved.players[0].teamId, destination.teams[0].id);
  assert.equal((await pg.query("SELECT team_id FROM players WHERE id='p'")).rows[0].team_id, "t");
  assert.equal(saved.competition.startsAt, "2027-01-01");
  assert.equal(saved.competition.rules.periodMinutes, 22);
  assert.equal(saved.currentCompetitionId, saved.competition.id);
  assert.deepEqual((await saveCompetitionData({ leagueId: "l", payload })).teams, saved.teams);
  const updated = await saveCompetitionData({ leagueId: "l", competitionId: saved.competition.id, payload: { ...saved.competition, name: "Actualizado", rules: { ...saved.competition.rules, drawPoints: 2 } } });
  assert.equal(updated.competition.rules.drawPoints, 2);
  await pg.exec("CREATE FUNCTION reject_test_team() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$; CREATE TRIGGER reject_test_team BEFORE INSERT ON teams FOR EACH ROW EXECUTE FUNCTION reject_test_team();");
  const invalid = { ...payload, id: `competition-${crypto.randomUUID()}` };
  await assert.rejects(saveCompetitionData({ leagueId: "l", payload: invalid }), /forced failure/);
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM competitions WHERE id=$1", [invalid.id])).rows[0].n, 0);
  await pg.exec("DROP TRIGGER reject_test_team ON teams; DROP FUNCTION reject_test_team();");
  const teamPayload = { id: `team-${crypto.randomUUID()}`, competitionId: 'old', name: 'Nuevo equipo', colors: '#123456' };
  const teamResult = await createCompetitionTeamData({ leagueId: 'l', payload: teamPayload });
  assert.equal(teamResult.team.name, 'NUEVO EQUIPO');
  assert.equal((await createCompetitionTeamData({ leagueId: 'l', payload: teamPayload })).replayed, true);
  await assert.rejects(createCompetitionTeamData({ leagueId: 'l', payload: { ...teamPayload, name: 'Otro' } }), /otros datos/);
  await pg.exec("INSERT INTO matches(id,league_id,competition_id,round,home_team_id,away_team_id) VALUES ('m','l','old',1,'t','t'); INSERT INTO match_participations(id,league_id,match_id,team_id) VALUES ('mp','l','m','t'); INSERT INTO match_participation_players(id,match_participation_id,player_id,player_name_snapshot) VALUES ('mpp','mp','p','JUGADOR ORIGINAL');");
  const snapshot = await getPostgresStore();
  await importPostgresStore(snapshot);
  await importPostgresStore(snapshot);
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM match_participation_players")).rows[0].n, 1);
  const withoutReports = structuredClone(snapshot);
  withoutReports.leagues[0].matchParticipations = [];
  await importPostgresStore(withoutReports);
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM match_participation_players")).rows[0].n, 1);
  const editedReport = structuredClone(snapshot);
  editedReport.leagues[0].matchParticipations[0].players = [];
  await importPostgresStore(editedReport);
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM match_participation_players")).rows[0].n, 0);
  await importPostgresStore(snapshot);
  const restored = await getPostgresStore();
  assert.deepEqual(restored.leagues[0].competitions, snapshot.leagues[0].competitions);
  assert.equal((await saveCompetitionData({ leagueId: "l", payload })).replayed, true);
  await pg.exec("SET enable_seqscan=off");
  const explain = await pg.query("EXPLAIN SELECT * FROM teams WHERE league_id=$1 AND competition_id=$2", ["l", "old"]);
  assert.match(JSON.stringify(explain.rows), /idx_teams_competition_setup/);
  console.log("PostgreSQL/PGlite OK: fresh schema, additive/idempotent migrations, create/copy/update, dates, retry, rollback, import/export and index.");
} catch (error) {
  console.error(`PostgreSQL validation failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pg.close();
  await postgresPool.end();
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
