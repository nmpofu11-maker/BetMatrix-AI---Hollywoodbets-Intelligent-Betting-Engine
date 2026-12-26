import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateHollywoodbetsSlip,
  calculateStakeRecoveryHedge,
  evaluateSlipGuardrails,
  getSoccerBonusRate,
  parseOddsToDecimal,
} from '../src/utils/hollywoodbetsRules.ts';

test('live ticket #2083007896692350 exact payout math (3 legs, 3% bonus, R25 stake)', () => {
  const slip = calculateHollywoodbetsSlip(
    [
      { match: 'Dodoma FC vs Young Africans SC', market: 'Full Time - Young Africans SC', odds: 1.22 },
      { match: 'Ceramica Cleopatra vs Al Ahly SC', market: 'Both Teams to Score - YES', odds: 1.75 },
      { match: 'Racing United FC vs Mount Pleasant FC', market: 'Full Time - Mount Pleasant FC', odds: 1.45 },
    ],
    25
  );
  assert.equal(slip.bonusPercent, 3);
  assert.ok(Math.abs(slip.netRawProfitOdds - 2.09575) < 0.0001);
  assert.equal(slip.netProfitZar, 53.97);
  assert.equal(slip.totalReturnZar, 78.97);
  assert.equal(slip.halaKashaEligible, true);
});

test('live ticket #2083007896976504 exact payout math (4 legs, 4% bonus, R40 stake)', () => {
  const slip = calculateHollywoodbetsSlip(
    [
      { match: 'Cong An Ha Noi FC vs Bac Ninh', market: 'Full Time - Home', odds: 1.20 },
      { match: 'Persepolis FC vs Chadormalu Ardakan', market: 'Full Time - Home', odds: 1.28 },
      { match: 'Al Jazira vs Al Dhafra', market: 'Full Time - Home', odds: 1.14 },
      { match: 'Shabab Al Ahli vs Al Wahda', market: 'Both Teams to Score - YES', odds: 1.55 },
    ],
    40
  );
  assert.equal(slip.bonusPercent, 4);
  assert.ok(Math.abs(slip.netRawProfitOdds - 1.714112) < 0.0001);
  assert.equal(slip.netProfitZar, 71.31);
  assert.equal(slip.totalReturnZar, 111.31);
  assert.ok(slip.stressTestHitProbPct < slip.impliedHitProbPct);
});

test('bonus tiers & DNB push tier drop (5 legs 10% -> 4 legs 4%)', () => {
  assert.equal(getSoccerBonusRate(1), 0);
  assert.equal(getSoccerBonusRate(2), 0.025);
  assert.equal(getSoccerBonusRate(3), 0.03);
  assert.equal(getSoccerBonusRate(4), 0.04);
  assert.equal(getSoccerBonusRate(5), 0.10);
  assert.equal(getSoccerBonusRate(10), 0.10);
  assert.equal(getSoccerBonusRate(11), 0.15);
  assert.equal(getSoccerBonusRate(16), 0.20);
  assert.equal(getSoccerBonusRate(25), 0.30);

  const slip = calculateHollywoodbetsSlip(
    [
      { odds: 1.3 },
      { odds: 1.4 },
      { odds: 1.5 },
      { odds: 1.6 },
      { odds: 1.35, market: 'Draw No Bet - Home' },
    ],
    50
  );
  assert.equal(slip.bonusPercent, 10);
  assert.equal(slip.dnbPushDrop?.tierDropped, true);
  assert.equal(slip.dnbPushDrop?.activeLegsAfterVoid, 4);
  assert.equal(slip.dnbPushDrop?.newBonusPercent, 4);
});

test('parseOddsToDecimal handles decimal, HB net, and fractional odds', () => {
  assert.equal(parseOddsToDecimal('1.45', 'decimal'), 1.45);
  assert.equal(parseOddsToDecimal('0.45', 'hb_net'), 1.45);
  assert.equal(parseOddsToDecimal('4-10', 'hb_net'), 1.4);
  assert.equal(parseOddsToDecimal('2/9', 'decimal'), 1.2222);
  assert.equal(parseOddsToDecimal('0,75', 'hb_net'), 1.75);
});

test('guardrails detect SRL, 0.95+ BTTS longshots, youth/lower tier, derby BTTS, and pending overlap', () => {
  const alerts = evaluateSlipGuardrails(
    [
      { homeTeam: 'Denmark SRL', awayTeam: 'Scotland SRL', league: 'Simulated Reality League', market: 'Home Win', odds: 1.60 },
      { homeTeam: 'MK Kfar Saba 1928', awayTeam: 'Dimona Sport Club', league: 'Israel Liga Alef', market: 'Both Teams to Score - YES', odds: 1.95 },
      { homeTeam: 'Raja Casablanca Athletic', awayTeam: 'Wydad AC', league: 'Morocco Botola', market: 'Both Teams to Score - YES', odds: 2.00 },
      { homeTeam: 'Pyramids FC', awayTeam: 'Zed FC', league: 'Egypt Premier League', market: 'Away Win', odds: 1.55 },
    ],
    [
      { id: '2083001234', legs: [{ homeTeam: 'Pyramids FC', awayTeam: 'Al Masry', targetTeam: 'Pyramids FC' }] },
    ]
  );

  const codes = alerts.map(a => a.code);
  assert.ok(codes.includes('SRL_VIRTUAL'));
  assert.ok(codes.includes('BTTS_LONGSHOT_TRAP'));
  assert.ok(codes.includes('YOUTH_OR_LOWER_TIER'));
  assert.ok(codes.includes('LOW_SCORING_DERBY'));
  assert.ok(codes.includes('PENDING_OVERLAP'));
});

test('middle-ground stake-recovery hedge protects original stake while keeping upside', () => {
  const h = calculateStakeRecoveryHedge(40, 111.31, 2.25);
  assert.equal(h.viable, true);
  assert.equal(h.hedgeStakeZar, 32);
  assert.ok(h.netProfitIfHedgeWinsZar >= 0);
  assert.equal(h.netProfitIfTicketWinsZar, 39.31);
});
