/**
 * Shared Hollywoodbets mathematical rules & pre-submit guardrails
 * derived from verified live settled tickets (#2083007896692350, #2083007896976504)
 * and post-mortem process audits.
 */

export interface SlipLegInput {
  id?: string;
  match?: string;
  homeTeam?: string;
  awayTeam?: string;
  targetTeam?: string;
  market?: string;
  league?: string;
  odds: number;
  kickoffISO?: string;
  drawOdds?: number;
}

export interface PendingTicketRef {
  id: string;
  legs?: Array<{
    homeTeam?: string;
    awayTeam?: string;
    targetTeam?: string;
    match?: string;
    market?: string;
  }>;
}

export interface HollywoodbetsSlipSummary {
  legCount: number;
  totalDecimalMultiplier: number;
  netRawProfitOdds: number;
  bonusRate: number;
  bonusPercent: number;
  finalNetProfitOdds: number;
  finalTotalMultiplier: number;
  netProfitZar: number; // Matches Hollywoodbets "Possible winnings" / preview "Payout"
  totalReturnZar: number; // Stake + Net Profit
  halaKashaEligible: boolean;
  impliedHitProbPct: number;
  stressTestHitProbPct: number; // -5% per-leg stress test
  dnbPushDrop: {
    activeLegsAfterVoid: number;
    newBonusPercent: number;
    tierDropped: boolean;
  } | null;
}

export type GuardrailSeverity = 'critical' | 'warning' | 'info';

export interface SlipGuardrailAlert {
  code:
    | 'SRL_VIRTUAL'
    | 'BTTS_LONGSHOT_TRAP'
    | 'YOUTH_OR_LOWER_TIER'
    | 'LOW_SCORING_DERBY'
    | 'PENDING_OVERLAP'
    | 'SINGLE_LEG_NO_BONUS'
    | 'TIER_DROP_RISK';
  severity: GuardrailSeverity;
  title: string;
  detail: string;
  legMatch?: string;
}

/**
 * Verified Hollywoodbets Soccer Bonus Bonanza tiers:
 * 2 legs: 2.5%, 3 legs: 3%, 4 legs: 4%, 5-10 legs: 10%,
 * 11-15 legs: 15%, 16-24 legs: 20%, 25+ legs: 30%.
 */
export function getSoccerBonusRate(legCount: number): number {
  if (legCount >= 25) return 0.30;
  if (legCount >= 16) return 0.20;
  if (legCount >= 11) return 0.15;
  if (legCount >= 5) return 0.10;
  if (legCount === 4) return 0.04;
  if (legCount === 3) return 0.03;
  if (legCount === 2) return 0.025;
  return 0;
}

/**
 * Parses Hollywoodbets net/fractional odds input into decimal odds.
 * Supports:
 * - "4-10" or "4/10" -> 1.40
 * - "0.45" (Hollywoodbets net profit display) -> 1.45 when mode === 'hb_net'
 * - "1.45" (standard decimal) -> 1.45
 */
export function parseOddsToDecimal(raw: string | number, mode: 'decimal' | 'hb_net' = 'decimal'): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return mode === 'hb_net' ? Number((raw + 1).toFixed(4)) : Number(raw.toFixed(4));
  }
  const s = String(raw || '').trim().replace(',', '.');
  if (!s) return 0;

  const fracMatch = s.match(/^(\d+(?:\.\d+)?)\s*[/-]\s*(\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = parseFloat(fracMatch[1]);
    const den = parseFloat(fracMatch[2]);
    if (den > 0 && Number.isFinite(num)) {
      return Number((1 + num / den).toFixed(4));
    }
  }

  const val = parseFloat(s);
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (mode === 'hb_net') {
    return Number((val + 1).toFixed(4));
  }
  // If user enters e.g. 0.45 while in decimal mode, leave it invalid/explicit rather than guessing silently
  return Number(val.toFixed(4));
}

export function calculateHollywoodbetsSlip(
  legs: SlipLegInput[],
  stakeZar: number
): HollywoodbetsSlipSummary {
  const validLegs = (legs || []).filter(l => Number.isFinite(Number(l?.odds)) && Number(l.odds) > 1);
  const legCount = validLegs.length;
  const stake = Number.isFinite(stakeZar) && stakeZar > 0 ? stakeZar : 0;

  if (legCount === 0) {
    return {
      legCount: 0,
      totalDecimalMultiplier: 0,
      netRawProfitOdds: 0,
      bonusRate: 0,
      bonusPercent: 0,
      finalNetProfitOdds: 0,
      finalTotalMultiplier: 0,
      netProfitZar: 0,
      totalReturnZar: 0,
      halaKashaEligible: stake >= 20,
      impliedHitProbPct: 0,
      stressTestHitProbPct: 0,
      dnbPushDrop: null,
    };
  }

  let totalDecimalMultiplier = 1;
  let impliedProb = 1;
  let stressedProb = 1;

  for (const leg of validLegs) {
    const dec = Number(leg.odds);
    totalDecimalMultiplier *= dec;
    const p = Math.min(0.99, Math.max(0.01, 1 / dec));
    impliedProb *= p;
    stressedProb *= Math.max(0.01, p - 0.05);
  }

  const netRawProfitOdds = Math.max(0, totalDecimalMultiplier - 1);
  const bonusRate = getSoccerBonusRate(legCount);
  const finalNetProfitOdds = netRawProfitOdds * (1 + bonusRate);
  const finalTotalMultiplier = 1 + finalNetProfitOdds;
  const netProfitZar = Number((stake * finalNetProfitOdds).toFixed(2));
  const totalReturnZar = Number((stake + netProfitZar).toFixed(2));

  const nextLegCount = Math.max(0, legCount - 1);
  const nextBonusRate = getSoccerBonusRate(nextLegCount);
  const dnbPushDrop =
    legCount >= 2 && nextBonusRate < bonusRate
      ? {
          activeLegsAfterVoid: nextLegCount,
          newBonusPercent: Number((nextBonusRate * 100).toFixed(1)),
          tierDropped: true,
        }
      : null;

  return {
    legCount,
    totalDecimalMultiplier: Number(totalDecimalMultiplier.toFixed(6)),
    netRawProfitOdds: Number(netRawProfitOdds.toFixed(6)),
    bonusRate,
    bonusPercent: Number((bonusRate * 100).toFixed(1)),
    finalNetProfitOdds: Number(finalNetProfitOdds.toFixed(6)),
    finalTotalMultiplier: Number(finalTotalMultiplier.toFixed(4)),
    netProfitZar,
    totalReturnZar,
    halaKashaEligible: stake >= 20,
    impliedHitProbPct: Number((impliedProb * 100).toFixed(2)),
    stressTestHitProbPct: Number((stressedProb * 100).toFixed(2)),
    dnbPushDrop,
  };
}

function normTeam(name?: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(fc|sc|ac|cf|afc|utd|united|athletic|club|sport|de|al)\b/g, ' ')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SRL_PATTERN = /\b(srl|simulated reality|virtual)\b/i;
const YOUTH_LOWER_PATTERN = /\b(u-?19|u-?20|u-?21|u-?23|youth|reserve|reserves|liga alef|liga bet|2nd division|second division|amateur|tier\s*[3-9])\b/i;
const LOW_SCORING_LEAGUE_PATTERN = /\b(botola|morocco|algeria.*ligue|tunisia.*ligue|iran.*pro)\b/i;
const BTTS_YES_PATTERN = /\b(btts|both teams to score|gg)\b/i;
const BTTS_NO_PATTERN = /\b(btts\s*[-:]?\s*no|ng|not to score)\b/i;
const DNB_PATTERN = /\b(dnb|draw no bet)\b/i;

export function evaluateSlipGuardrails(
  legs: SlipLegInput[],
  pendingTickets: PendingTicketRef[] = []
): SlipGuardrailAlert[] {
  const alerts: SlipGuardrailAlert[] = [];
  if (!Array.isArray(legs) || legs.length === 0) return alerts;

  const hasDnb = legs.some(l => DNB_PATTERN.test(l.market || ''));
  const summary = calculateHollywoodbetsSlip(legs, 100);
  if (hasDnb && summary.dnbPushDrop?.tierDropped) {
    alerts.push({
      code: 'TIER_DROP_RISK',
      severity: 'info',
      title: `DNB Push Drops Bonus (${summary.bonusPercent}% → ${summary.dnbPushDrop.newBonusPercent}%)`,
      detail: `A Draw No Bet push voids that leg at 1.00 and reduces the active count to ${summary.dnbPushDrop.activeLegsAfterVoid} legs, lowering your Soccer Bonus Bonanza tier.`,
    });
  }

  // Collect teams already sitting on active pending tickets
  const pendingTeamMap = new Map<string, string>();
  for (const t of pendingTickets || []) {
    if (!t?.id || !Array.isArray(t.legs)) continue;
    for (const pl of t.legs) {
      for (const raw of [pl.targetTeam, pl.homeTeam, pl.awayTeam]) {
        const key = normTeam(raw);
        if (key && key.length >= 4 && !pendingTeamMap.has(key)) {
          pendingTeamMap.set(key, t.id);
        }
      }
    }
  }

  for (const leg of legs) {
    const matchLabel = leg.match || `${leg.homeTeam || ''} vs ${leg.awayTeam || ''}`.trim();
    const combinedText = `${leg.league || ''} ${matchLabel} ${leg.homeTeam || ''} ${leg.awayTeam || ''}`;
    const market = leg.market || '';
    const odds = Number(leg.odds) || 0;

    if (SRL_PATTERN.test(combinedText)) {
      alerts.push({
        code: 'SRL_VIRTUAL',
        severity: 'critical',
        title: 'Simulated Reality League (Auto-Skip)',
        detail: `${matchLabel} is a virtual RNG simulation with zero real-world team news or tactical edge.`,
        legMatch: matchLabel,
      });
    }

    const isBttsYes = BTTS_YES_PATTERN.test(market) && !BTTS_NO_PATTERN.test(market);
    if (isBttsYes && odds >= 1.95) {
      alerts.push({
        code: 'BTTS_LONGSHOT_TRAP',
        severity: 'critical',
        title: `0.95+ BTTS Longshot Trap (${odds.toFixed(2)} dec)`,
        detail: `Never force a ${(odds - 1).toFixed(2)}+ (${odds.toFixed(2)} dec) BTTS Yes just to hit a higher bonus tier. A clean 3–4 leg ticket beats a 5-leg slip sunk by an underdog blank.`,
        legMatch: matchLabel,
      });
    }

    if (YOUTH_LOWER_PATTERN.test(combinedText)) {
      alerts.push({
        code: 'YOUTH_OR_LOWER_TIER',
        severity: 'warning',
        title: 'Youth / Lower-Tier Variance',
        detail: `${matchLabel} (${leg.league || 'Lower/Youth tier'}) carries unverified rotation and underdog shutout variance.`,
        legMatch: matchLabel,
      });
    }

    if (LOW_SCORING_LEAGUE_PATTERN.test(combinedText) && isBttsYes) {
      alerts.push({
        code: 'LOW_SCORING_DERBY',
        severity: 'warning',
        title: 'Low-Scoring League / Derby BTTS Risk',
        detail: `${matchLabel} (${leg.league || 'Tight league'}) is historically prone to cagey 0–0 / 1–0 scorelines. Verify draw odds before keeping BTTS Yes.`,
        legMatch: matchLabel,
      });
    }

    // Check overlap against existing pending slips
    const checkedKeys = new Set<string>();
    for (const rawTeam of [leg.targetTeam, leg.homeTeam, leg.awayTeam]) {
      const k = normTeam(rawTeam);
      if (k && k.length >= 4 && !checkedKeys.has(k) && pendingTeamMap.has(k)) {
        checkedKeys.add(k);
        alerts.push({
          code: 'PENDING_OVERLAP',
          severity: 'warning',
          title: `Ticket Overlap: ${rawTeam}`,
          detail: `${rawTeam} is already active on pending ticket #${pendingTeamMap.get(k)}. Avoid stacking the same match variance across multiple slips.`,
          legMatch: matchLabel,
        });
        break;
      }
    }
  }

  return alerts;
}

/**
 * Middle-ground stake-recovery hedge:
 * Bets just enough on the counter-outcome to recover the original stake if the main slip loses,
 * keeping most of the upside if the main slip wins.
 */
export function calculateStakeRecoveryHedge(
  stakeZar: number,
  totalReturnZar: number,
  counterOddsDecimal: number
): {
  hedgeStakeZar: number;
  returnIfTicketWinsZar: number;
  netProfitIfTicketWinsZar: number;
  returnIfHedgeWinsZar: number;
  netProfitIfHedgeWinsZar: number;
  viable: boolean;
} {
  if (stakeZar <= 0 || totalReturnZar <= stakeZar || counterOddsDecimal <= 1.05) {
    return {
      hedgeStakeZar: 0,
      returnIfTicketWinsZar: totalReturnZar,
      netProfitIfTicketWinsZar: totalReturnZar - stakeZar,
      returnIfHedgeWinsZar: 0,
      netProfitIfHedgeWinsZar: -stakeZar,
      viable: false,
    };
  }
  const hedgeStakeZar = Number((stakeZar / (counterOddsDecimal - 1)).toFixed(2));
  const returnIfHedgeWinsZar = Number((hedgeStakeZar * counterOddsDecimal).toFixed(2));
  const totalOutlay = stakeZar + hedgeStakeZar;
  const viable = hedgeStakeZar < totalReturnZar - stakeZar;

  return {
    hedgeStakeZar,
    returnIfTicketWinsZar: Number(totalReturnZar.toFixed(2)),
    netProfitIfTicketWinsZar: Number((totalReturnZar - totalOutlay).toFixed(2)),
    returnIfHedgeWinsZar,
    netProfitIfHedgeWinsZar: Number((returnIfHedgeWinsZar - totalOutlay).toFixed(2)),
    viable,
  };
}

export const HOLLYWOODBETS_MASTER_RULES_PROMPT = `
VERIFIED HOLLYWOODBETS MASTER RULEBOOK (from settled winning tickets & audits):
1. Odds & Payout Math:
   - Total Decimal Multiplier = Product of decimal odds. Net Raw Profit Odds = Multiplier - 1.00.
   - Soccer Bonus Bonanza Tiers: 2 legs=2.5%, 3=3%, 4=4%, 5-10=10%, 11-15=15%, 16-24=20%, 25+=30%.
   - Final Net Profit Odds = Net Raw Profit Odds * (1 + Bonus%). Total Return = Stake + (Stake * Final Net Profit Odds).
   - A Draw No Bet (DNB) push voids that leg at 1.00 and drops the active leg count by 1 (which can reduce a 5-leg 10% bonus to 4 legs at 4%).
   - Bets of R20.00+ qualify for Hollywoodbets Hala Kasha draw.
2. Hard-Won Tactical Guardrails:
   - Never force 0.95+ (1.95+ decimal) BTTS Yes longshots just to reach 5 legs for the 10% bonus.
   - Always skip Simulated Reality League (SRL) virtual RNG matches.
   - Treat U19/U20/U21/U23/Reserve and lower-tier regional leagues as high unverified rotation risk.
   - Respect pre-kickoff favorite odds drift (e.g. 1.70 -> 1.90): pivot to BTTS Yes or DNB, or cut the leg rather than forcing straight 1X2.
   - Never bet BTTS Yes against elite low-conceding home defenses (<0.35 goals/game); back Home Win or DNB instead.
   - Avoid low-scoring derbies/stalemate leagues (tight Draw price ~2.75-2.95) on BTTS Yes.
   - Zero ticket overlap: do not duplicate high-variance teams across multiple pending slips.
   - Always separate Probability, EV, and Payout; show -5% per-leg stress test and never label any accumulator "safe".
   - Pre-match check 60 minutes before kickoff for confirmed lineups, starting keeper absences, and travel congestion.
   - Always treat ~20.00 odds as an earned ceiling on deep slates, never a forced quota on thin cards.
`;
