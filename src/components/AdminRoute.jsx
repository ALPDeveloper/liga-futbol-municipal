import { saveCompetitionInApi, mergeCompetitionResult, importCompetitionPlayersInApi } from "../lib/competitionApi.js";
import { useRef } from "react";
import { createTeamInApi } from "../lib/teamApi.js";
import {
  addLeague,
  addAnnouncement,
  addMediaItem,
  addAppearanceAdjustment,
  addDisciplineAdjustment,
  addDisciplineLink,
  addDisciplineReset,
  addMatch,
  addPlayer,
  addPlayerInjury,
  addPlayerSanction,
  addSponsor,
  addTeamAffiliation,
  addVenue,
  advancePlayoffPhase,
  deleteMatch,
  deletePlayoffMatches,
  deleteAnnouncement,
  deleteAppearanceAdjustment,
  deleteDisciplineAdjustment,
  deleteDisciplineLink,
  deleteDisciplineReset,
  deleteLeague,
  deleteMediaItem,
  deletePlayer,
  deletePlayerInjury,
  deletePlayerSanction,
  deleteSponsor,
  deleteTeam,
  deleteTeamAffiliation,
  deleteVenue,
  generateSchedule,
  generatePlayoffBracket,
  mergeDuplicatePlayer,
  resolveMatchEventDiscipline,
  saveIdentity,
  saveMatchParticipation,
  saveMatchSheet,
  saveResult,
  toggleLeagueStatus,
  updateLeagueRules,
  updateLeagueMembership,
  updateAnnouncement,
  updateMatch,
  updateMediaItem,
  updatePlayer,
  updatePlayerInjury,
  updatePlayerSanction,
  updateSponsor,
  updateTeam,
  updateTeamAffiliationPlayerNumber,
  updateVenue
} from "../lib/actions.js";
import { createUser } from "../lib/userApi.js";
import { deleteLeagueFromApi } from "../lib/leagueApi.js";
import { advancePlayoffPhaseInApi, createMatchInApi, deleteMatchInApi, deletePlayoffMatchesInApi, generatePlayoffBracketInApi, resolveMatchDisciplineInApi, saveAdminMatchParticipationInApi, saveMatchResultInApi, saveMatchSheetInApi, updateMatchInApi } from "../lib/matchApi.js";
import { createPlayerInApi, deletePlayerInApi, mergeDuplicatePlayerInApi, updatePlayerInApi } from "../lib/playerApi.js";
import { updateLeagueRulesInApi } from "../lib/rulesApi.js";
import { findDuplicatePlayer, normalizePlayerNameForMatch, validatePlayerFullName } from "../lib/playerValidation.js";
import { AdminView } from "./AdminView.jsx";

export function AdminRoute({
  adminPanel,
  applyApiStore,
  authToken,
  canUseSuperAdmin,
  commit,
  currentUser,
  heroImage,
  league,
  selectedAccess,
  setAdminPanel,
  setApiStatus,
  setUserListRefreshKey,
  store,
  userListRefreshKey
}) {
  const teamOperation = useRef(null);
  async function createTeamFromPanel(payload) {
    if (!authToken) throw new Error("Inicia sesión para guardar el equipo en el servidor.");
    const signature = JSON.stringify([league.id, payload]);
    if (teamOperation.current?.signature !== signature) teamOperation.current = { signature, id: `team-${crypto.randomUUID()}` };
    const result = await createTeamInApi(authToken, league.id, { ...payload, id: teamOperation.current.id });
    applyApiStore((current) => ({ ...current, leagues: current.leagues.map((item) => item.id !== league.id ? item : {
      ...item, teams: [...item.teams.filter((team) => team.id !== result.team.id), result.team]
    }) }));
    teamOperation.current = null;
    setApiStatus("connected");
    return result;
  }
  async function saveTournament(payload, competitionId = "") {
    if (!authToken) throw new Error("Inicia sesión para guardar el torneo en el servidor.");
    const result = await saveCompetitionInApi(authToken, league.id, payload, competitionId);
    applyApiStore((current) => mergeCompetitionResult(current, league.id, result));
  }

  async function registerPreviousPlayers(competitionId, assignments) {
    if (!authToken) throw new Error("Inicia sesión para inscribir jugadores.");
    const result = await importCompetitionPlayersInApi(authToken, league.id, competitionId, assignments);
    const ids = new Set(result.players.map((player) => player.id));
    applyApiStore((current) => ({ ...current, leagues: current.leagues.map((item) => item.id !== league.id ? item : {
      ...item, players: [...item.players.filter((player) => !ids.has(player.id)), ...result.players]
    }) }));
    return result;
  }

  async function resetDemo() {
    if (!import.meta.env.DEV) {
      window.alert("Restaurar demo esta deshabilitado fuera del entorno de desarrollo.");
      return;
    }
    const seedModulePath = "../data/seedData.js";
    const { seedData } = await import(/* @vite-ignore */ seedModulePath);
    setAdminPanel("league");
    commit(seedData);
  }

  async function createLeagueWithAdmin(payload) {
    const nextStore = addLeague(store, { ...payload, ownerEmail: payload.adminEmail || payload.ownerEmail });
    const newLeagueId = nextStore.currentLeagueId;
    setAdminPanel("league");
    commit(nextStore);

    if (payload.adminEmail && authToken) {
      try {
        const result = await createUser(authToken, {
          name: payload.adminName || `Admin ${payload.name}`,
          email: payload.adminEmail,
          role: "league_admin",
          leagueId: newLeagueId
        });
        setApiStatus("connected");
        if (result?.invitation?.whatsappMessage) {
          window.alert(`Liga creada. Invitacion del administrador:\n\n${result.invitation.whatsappMessage}`);
        }
      } catch (userError) {
        window.alert(`La liga se creo, pero no se pudo generar la invitacion del usuario admin: ${userError.message}`);
      }
    }
  }

  async function deleteLeagueWithCleanup(leagueId) {
    if (store.leagues.length <= 1) {
      window.alert("No se puede eliminar la unica liga registrada.");
      return;
    }

    if (authToken && canUseSuperAdmin) {
      try {
        const response = await deleteLeagueFromApi(authToken, leagueId);
        applyApiStore(response.store);
        setApiStatus("connected");
        setUserListRefreshKey((value) => value + 1);
        window.alert(`Liga eliminada. Tambien se eliminaron ${response.removedAdmins} usuario(s) administrador(es) de esa liga.`);
        return;
      } catch (deleteError) {
        window.alert(`No se pudo eliminar la liga: ${deleteError.message}`);
        return;
      }
    }

    commit(deleteLeague(store, leagueId));
    setUserListRefreshKey((value) => value + 1);
  }

  function guardPlayerName(payload, excludePlayerId = "") {
    const result = validatePlayerFullName(payload.name);
    if (!result.valid) {
      window.alert(result.message);
      return false;
    }

    const duplicate = findDuplicatePlayer(league, payload, excludePlayerId);
    if (!duplicate) return true;

    const duplicateTeam = league.teams.find((team) => team.id === duplicate.teamId);
    const duplicateCompetition = league.competitions?.find((competition) => competition.id === duplicate.competitionId);
    const details = [
      duplicateTeam?.name ? `Equipo: ${duplicateTeam.name}` : "",
      duplicateCompetition?.name ? `Categoria: ${duplicateCompetition.name}` : ""
    ].filter(Boolean).join("\n");

    window.alert(`Este jugador ya esta registrado como ${duplicate.name}.\n${details}\n\nNo se guardo un registro duplicado.`);
    return false;
  }

  async function saveRules(payload) {
    const localStore = updateLeagueRules(store, league.id, payload);

    if (!authToken) {
      commit(localStore);
      return;
    }

    try {
      const apiStore = await updateLeagueRulesInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
    } catch {
      commit(localStore);
    }
  }

  async function createMatchFromPanel(payload) {
    if (!authToken) {
      commit(addMatch(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await createMatchInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      window.alert(matchError.message || "No se pudo crear el partido.");
      return false;
    }
  }

  async function updateMatchFromPanel(matchId, payload) {
    if (!authToken) {
      commit(updateMatch(store, league.id, matchId, payload));
      return true;
    }
    try {
      const apiStore = await updateMatchInApi(authToken, league.id, matchId, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      window.alert(matchError.message || "No se pudo actualizar el partido.");
      return false;
    }
  }

  async function deleteMatchFromPanel(matchId) {
    if (!authToken) {
      commit(deleteMatch(store, league.id, matchId));
      return true;
    }
    try {
      const apiStore = await deleteMatchInApi(authToken, league.id, matchId);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      window.alert(matchError.message || "No se pudo eliminar el partido.");
      return false;
    }
  }

  async function deletePlayoffMatchesFromPanel(payload) {
    if (!authToken) {
      commit(deletePlayoffMatches(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await deletePlayoffMatchesInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      window.alert(matchError.message || "No se pudo eliminar la liguilla.");
      return false;
    }
  }

  async function generatePlayoffBracketFromPanel(payload) {
    if (!authToken) {
      commit(generatePlayoffBracket(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await generatePlayoffBracketInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      throw new Error(matchError.message || "No se pudo generar la liguilla.");
    }
  }

  async function advancePlayoffPhaseFromPanel(payload) {
    if (!authToken) {
      commit(advancePlayoffPhase(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await advancePlayoffPhaseInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      throw new Error(matchError.message || "No se pudo generar la siguiente fase.");
    }
  }

  async function createPlayerFromPanel(payload) {
    if (!guardPlayerName(payload)) return false;
    if (!authToken) {
      const nextStore = addPlayer(store, league.id, payload);
      commit(nextStore);
      const nextLeague = nextStore.leagues.find((item) => item.id === league.id);
      const player = [...(nextLeague?.players || [])].reverse().find((item) => (
        item.teamId === payload.teamId &&
        normalizePlayerNameForMatch(item.name) === normalizePlayerNameForMatch(payload.name)
      ));
      return { player };
    }
    try {
      const apiStore = await createPlayerInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      const nextLeague = apiStore.leagues.find((item) => item.id === league.id);
      const player = [...(nextLeague?.players || [])].reverse().find((item) => (
        item.teamId === payload.teamId &&
        normalizePlayerNameForMatch(item.name) === normalizePlayerNameForMatch(payload.name)
      ));
      return { player };
    } catch (playerError) {
      window.alert(playerError.message || "No se pudo registrar el jugador.");
      return false;
    }
  }

  async function updatePlayerFromPanel(playerId, payload) {
    if (!guardPlayerName(payload, playerId)) return false;
    if (!authToken) {
      commit(updatePlayer(store, league.id, playerId, payload));
      return true;
    }
    try {
      const apiStore = await updatePlayerInApi(authToken, league.id, playerId, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (playerError) {
      window.alert(playerError.message || "No se pudo actualizar el jugador.");
      return false;
    }
  }

  async function deletePlayerFromPanel(playerId) {
    if (!authToken) {
      commit(deletePlayer(store, league.id, playerId));
      return true;
    }
    try {
      const apiStore = await deletePlayerInApi(authToken, league.id, playerId);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (playerError) {
      window.alert(playerError.message || "No se pudo eliminar el jugador.");
      return false;
    }
  }

  async function mergeDuplicatePlayerFromPanel(payload) {
    if (!authToken) {
      commit(mergeDuplicatePlayer(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await mergeDuplicatePlayerInApi(authToken, league.id, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (playerError) {
      window.alert(playerError.message || "No se pudo fusionar el jugador duplicado.");
      throw new Error(playerError.message || "No se pudo fusionar el jugador duplicado.");
    }
  }

  async function saveResultFromPanel(payload) {
    if (!authToken) {
      commit(saveResult(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await saveMatchResultInApi(authToken, league.id, payload.matchId, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      window.alert(matchError.message || "No se pudo guardar el resultado.");
      return false;
    }
  }

  async function saveMatchSheetFromPanel(payload) {
    if (!authToken) {
      commit(saveMatchSheet(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await saveMatchSheetInApi(authToken, league.id, payload.matchId, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (matchError) {
      throw new Error(matchError.message || "No se pudo publicar el acta.");
    }
  }

  async function saveMatchParticipationFromPanel(payload) {
    if (!authToken) {
      commit(saveMatchParticipation(store, league.id, {
        ...payload,
        submittedByUserId: currentUser?.id || "",
        correctedByUserId: currentUser?.id || ""
      }));
      return true;
    }
    try {
      const response = await saveAdminMatchParticipationInApi(authToken, league.id, payload.matchId, payload.teamId, payload);
      if (response.store) applyApiStore(response.store);
      setApiStatus("connected");
      return true;
    } catch (participationError) {
      throw new Error(participationError.message || "No se pudo guardar la convocatoria.");
    }
  }

  async function resolveMatchDisciplineFromPanel(payload) {
    if (!authToken) {
      commit(resolveMatchEventDiscipline(store, league.id, payload));
      return true;
    }
    try {
      const apiStore = await resolveMatchDisciplineInApi(authToken, league.id, payload.matchId, payload);
      applyApiStore(apiStore);
      setApiStatus("connected");
      return true;
    } catch (disciplineError) {
      window.alert(disciplineError.message || "No se pudo resolver la sancion.");
      return false;
    }
  }

  return (
    <AdminView
      adminPanel={adminPanel}
      canUseSuperAdmin={canUseSuperAdmin}
      currentUser={currentUser}
      selectedAccess={selectedAccess}
      authToken={authToken}
      heroImage={heroImage}
      league={league}
      onAddAnnouncement={(payload) => commit(addAnnouncement(store, league.id, payload))}
      onAddAppearanceAdjustment={(payload) => commit(addAppearanceAdjustment(store, league.id, payload))}
      onRegisterPlayers={registerPreviousPlayers}
      onAddCompetition={(payload) => saveTournament(payload)}
      onAddDisciplineAdjustment={(payload) => commit(addDisciplineAdjustment(store, league.id, payload))}
      onAddDisciplineLink={(payload) => commit(addDisciplineLink(store, league.id, payload))}
      onAddDisciplineReset={(payload) => commit(addDisciplineReset(store, league.id, payload))}
      onAddLeague={createLeagueWithAdmin}
      onAddMatch={createMatchFromPanel}
      onAddMediaItem={(payload) => commit(addMediaItem(store, league.id, payload))}
      onAddPlayer={createPlayerFromPanel}
      onAddPlayerInjury={(payload) => commit(addPlayerInjury(store, league.id, payload))}
      onAddSponsor={(leagueId, payload) => commit(addSponsor(store, leagueId, payload))}
      onAddTeam={createTeamFromPanel}
      onAddTeamAffiliation={(payload) => commit(addTeamAffiliation(store, league.id, payload))}
      onAddVenue={(payload) => commit(addVenue(store, league.id, payload))}
      onDeleteAnnouncement={(announcementId) => commit(deleteAnnouncement(store, league.id, announcementId))}
      onDeleteAppearanceAdjustment={(adjustmentId) => commit(deleteAppearanceAdjustment(store, league.id, adjustmentId))}
      onDeleteDisciplineAdjustment={(adjustmentId) => commit(deleteDisciplineAdjustment(store, league.id, adjustmentId))}
      onDeleteDisciplineLink={(linkId) => commit(deleteDisciplineLink(store, league.id, linkId))}
      onDeleteDisciplineReset={(resetId) => commit(deleteDisciplineReset(store, league.id, resetId))}
      onDeleteMatch={deleteMatchFromPanel}
      onDeletePlayoffMatches={deletePlayoffMatchesFromPanel}
      onDeleteLeague={deleteLeagueWithCleanup}
      onDeleteMediaItem={(mediaId) => commit(deleteMediaItem(store, league.id, mediaId))}
      onDeletePlayer={deletePlayerFromPanel}
      onDeletePlayerInjury={(injuryId) => commit(deletePlayerInjury(store, league.id, injuryId))}
      onDeletePlayerSanction={(sanctionId) => commit(deletePlayerSanction(store, league.id, sanctionId))}
      onDeleteSponsor={(leagueId, sponsorId) => commit(deleteSponsor(store, leagueId, sponsorId))}
      onDeleteTeam={(teamId) => commit(deleteTeam(store, league.id, teamId))}
      onDeleteTeamAffiliation={(affiliationId) => commit(deleteTeamAffiliation(store, league.id, affiliationId))}
      onDeleteVenue={(venueId) => commit(deleteVenue(store, league.id, venueId))}
      onResetDemo={resetDemo}
      onAddPlayerSanction={(payload) => commit(addPlayerSanction(store, league.id, payload))}
      onGenerateSchedule={(payload) => commit(generateSchedule(store, league.id, payload))}
      onGeneratePlayoffBracket={generatePlayoffBracketFromPanel}
      onAdvancePlayoffPhase={advancePlayoffPhaseFromPanel}
      onSaveIdentity={(payload) => commit(saveIdentity(store, league.id, payload))}
      onSaveMatchParticipation={saveMatchParticipationFromPanel}
      onSaveMatchSheet={saveMatchSheetFromPanel}
      onSaveRules={saveRules}
      onSaveResult={saveResultFromPanel}
      onResolveMatchDiscipline={resolveMatchDisciplineFromPanel}
      onSetAdminPanel={setAdminPanel}
      onToggleLeague={(leagueId) => commit(toggleLeagueStatus(store, leagueId))}
      onUpdateAnnouncement={(announcementId, payload) => commit(updateAnnouncement(store, league.id, announcementId, payload))}
      onUpdateCompetition={(competitionId, payload) => saveTournament(payload, competitionId)}
      onUpdateLeagueMembership={(leagueId, payload) => commit(updateLeagueMembership(store, leagueId, payload))}
      onUpdateMatch={updateMatchFromPanel}
      onUpdateMediaItem={(mediaId, payload) => commit(updateMediaItem(store, league.id, mediaId, payload))}
      onUpdatePlayerInjury={(injuryId, payload) => commit(updatePlayerInjury(store, league.id, injuryId, payload))}
      onUpdatePlayerSanction={(sanctionId, payload) => commit(updatePlayerSanction(store, league.id, sanctionId, payload))}
      onUpdateSponsor={(leagueId, sponsorId, payload) => commit(updateSponsor(store, leagueId, sponsorId, payload))}
      onUpdatePlayer={updatePlayerFromPanel}
      onUpdateTeam={(teamId, payload) => commit(updateTeam(store, league.id, teamId, payload))}
      onMergeDuplicatePlayer={mergeDuplicatePlayerFromPanel}
      onUpdateTeamAffiliationPlayerNumber={(affiliationId, payload) => commit(updateTeamAffiliationPlayerNumber(store, league.id, affiliationId, payload))}
      onUpdateVenue={(venueId, payload) => commit(updateVenue(store, league.id, venueId, payload))}
      applyApiStore={applyApiStore}
      store={store}
      userListRefreshKey={userListRefreshKey}
    />
  );
}
