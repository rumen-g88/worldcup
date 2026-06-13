import { getPool } from '../connection.js';
import type { TeamRating } from '../../types/index.js';

/** Persist a batch of ratings and global parameters from one fit run. */
export async function saveTeamRatings(
  ratings: TeamRating[],
  fitLoss: number,
  nFixtures: number,
): Promise<void> {
  if (ratings.length === 0) return;
  const pool = getPool();
  for (const r of ratings) {
    await pool.execute(
      `INSERT INTO team_ratings (fitted_at, team_id, attack, defence, model_version, fit_loss, n_fixtures)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [r.fittedAt, r.teamId, r.attack, r.defence, r.modelVersion, fitLoss, nFixtures],
    );
  }
}

/** Load the most recent fitted ratings (all teams, same fitted_at). */
export async function loadLatestRatings(): Promise<TeamRating[]> {
  const pool = getPool();
  const [rows] = await pool.query<{ fitted_at: Date; team_id: number; attack: number; defence: number; model_version: string }[] & import('mysql2').RowDataPacket[]>(
    `SELECT tr.*
     FROM team_ratings tr
     INNER JOIN (
       SELECT MAX(fitted_at) AS max_at FROM team_ratings
     ) latest ON tr.fitted_at = latest.max_at`,
  );

  return (rows as Array<{ fitted_at: Date; team_id: number; attack: number; defence: number; model_version: string }>).map((r) => ({
    teamId: r.team_id,
    attack: Number(r.attack),
    defence: Number(r.defence),
    modelVersion: r.model_version,
    fittedAt: r.fitted_at,
  }));
}
