import type { Puzzle } from '../engine/types';

export const LEVELS_PER_CAMPAIGN = 100;
export type CampaignTier = 'Kitten' | 'Playful' | 'Explorer' | 'Champion' | 'Grandmaster';
export type LegacyCampaignTier = CampaignTier | 'Clever' | 'Master' | 'Adventurer' | 'Legend';
export interface CampaignLevel extends Puzzle {
  levelNumber: number;
  tier: LegacyCampaignTier;
  mirrorsLevelId?: string;
}
export interface CampaignTierInfo {
  name: CampaignTier;
  label: string;
  badge: string;
  startLevel: number;
  endLevel: number;
  gridSizes: string;
}
export interface CampaignInfo {
  id: string;
  number: number;
  name: string;
  startLevel: number;
  endLevel: number;
  levelCount: number;
}
export interface CampaignPack extends CampaignInfo {
  levels: CampaignLevel[];
  tiers: CampaignTierInfo[];
}
// 5 equal groups of 20 levels per 100-level campaign pack.
export const CAMPAIGN_TIERS: CampaignTierInfo[] = [
  { name: 'Kitten', label: 'Tier 1: Kitten', badge: '🐾', startLevel: 1, endLevel: 20, gridSizes: '4×4 – 7×7' },
  { name: 'Playful', label: 'Tier 2: Playful', badge: '🧶', startLevel: 21, endLevel: 40, gridSizes: '7×7 – 9×9' },
  { name: 'Explorer', label: 'Tier 3: Explorer', badge: '🗺️', startLevel: 41, endLevel: 60, gridSizes: '8×8 – 10×10' },
  { name: 'Champion', label: 'Tier 4: Champion', badge: '🏆', startLevel: 61, endLevel: 80, gridSizes: '9×9 – 10×10' },
  { name: 'Grandmaster', label: 'Tier 5: Grandmaster', badge: '💎', startLevel: 81, endLevel: 100, gridSizes: '11×11 – 12×12' },
];
// Original 9-tier ranges retained solely for backward-compatible validation of Campaigns 1–9.
const LEGACY_TIER_RANGES: Array<{ name: LegacyCampaignTier; startLevel: number; endLevel: number }> = [
  { name: 'Kitten', startLevel: 1, endLevel: 10 },
  { name: 'Playful', startLevel: 11, endLevel: 25 },
  { name: 'Clever', startLevel: 26, endLevel: 40 },
  { name: 'Master', startLevel: 41, endLevel: 50 },
  { name: 'Explorer', startLevel: 51, endLevel: 60 },
  { name: 'Adventurer', startLevel: 61, endLevel: 70 },
  { name: 'Champion', startLevel: 71, endLevel: 80 },
  { name: 'Legend', startLevel: 81, endLevel: 90 },
  { name: 'Grandmaster', startLevel: 91, endLevel: 100 },
];
export function getTierForPosition(pos1Based: number): CampaignTierInfo {
  return CAMPAIGN_TIERS.find(t => pos1Based >= t.startLevel && pos1Based <= t.endLevel) ?? CAMPAIGN_TIERS[0];
}
export function getCampaignTierForLevel(campaign: CampaignPack, levelNumber: number): CampaignTierInfo | undefined {
  return campaign.tiers.find(t => levelNumber >= t.startLevel && levelNumber <= t.endLevel);
}
export function defineCampaign(number: number, levels: CampaignLevel[]): CampaignPack {
  if (!Number.isSafeInteger(number) || number < 1 || !Number.isSafeInteger(number * LEVELS_PER_CAMPAIGN)) throw new Error('Campaign number must be a positive safe integer');
  if (levels.length !== LEVELS_PER_CAMPAIGN) throw new Error(`Campaign ${number} must contain ${LEVELS_PER_CAMPAIGN} levels`);
  const offset = (number - 1) * LEVELS_PER_CAMPAIGN;
  for (const [index, level] of levels.entries()) {
    const pos = index + 1;
    const expected = offset + pos;
    if (level.levelNumber !== expected || level.id !== `level-${expected}`) throw new Error(`Campaign ${number} has invalid numbering at position ${pos}`);
    const currentTier = CAMPAIGN_TIERS.find(t => pos >= t.startLevel && pos <= t.endLevel);
    const legacyTier = LEGACY_TIER_RANGES.find(t => pos >= t.startLevel && pos <= t.endLevel);
    if (level.tier !== currentTier?.name && level.tier !== legacyTier?.name) {
      throw new Error(`Level ${expected} has the wrong tier`);
    }
  }
  return {
    id: `campaign-${number}`, number, name: `Campaign ${number}`,
    startLevel: offset + 1, endLevel: offset + LEVELS_PER_CAMPAIGN, levelCount: levels.length, levels,
    tiers: CAMPAIGN_TIERS.map(t => ({ ...t, startLevel: t.startLevel + offset, endLevel: t.endLevel + offset })),
  };
}
