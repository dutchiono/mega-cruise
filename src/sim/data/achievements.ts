import { AchievementDef } from '@/sim/types';

export const ACHIEVEMENT_CATALOG: AchievementDef[] = [
  {
    id: 'maiden_voyage',
    title: 'Sea Legs',
    description: 'Complete your first voyage and return to Pier 9 Drydock.',
    icon: '⛵',
    rewardFunds: 500,
  },
  {
    id: 'hull_refit',
    title: 'Welder’s Delight',
    description: 'Widen your hull or stamp an extra deck onto your ship.',
    icon: '🔧',
    rewardFunds: 750,
  },
  {
    id: 'debt_captain',
    title: 'Creative Financing',
    description: 'Take out your first Maritime Bank Loan to grow the boat.',
    icon: '🏦',
    rewardFunds: 500,
  },
  {
    id: 'hands_on_boss',
    title: 'Room 2B Micromanager',
    description: 'Earn $150+ in Hands-On Micro Tips from manually stationed crew.',
    icon: '⭐',
    rewardFunds: 750,
  },
  {
    id: 'smart_purser',
    title: 'Hands-Free Captain',
    description: 'Reach Tier 2 and unlock Smart Manager (Chief Purser AI).',
    icon: '🤖',
    rewardFunds: 1000,
  },
  {
    id: 'bigger_boat',
    title: 'Gonna Need a Bigger Boat',
    description: 'Trade in the Coastal Bucket and commission a Regional Party Ferry or larger.',
    icon: '🚢',
    rewardFunds: 1500,
  },
  {
    id: 'hotdog_to_michelin',
    title: 'From Snack Bar to Michelin',
    description: 'Unlock Michelin Restaurant and hire an Executive Chef.',
    icon: '👨‍🍳',
    rewardFunds: 2000,
  },
  {
    id: 'false_flag_bandit',
    title: 'Maritime Loophole',
    description: 'Register a Flag of Convenience, Rogue Micronation, or False Flag.',
    icon: '🏴',
    rewardFunds: 1000,
  },
  {
    id: 'poop_cruise_survivor',
    title: 'Documentary Survivor',
    description: 'Survive a Norovirus outbreak or full Poop Cruise catastrophe.',
    icon: '🧻',
    rewardFunds: 1500,
  },
  {
    id: 'perpetual_casino',
    title: 'The Endless Casino',
    description: 'Unlock and sail on the Endgame Perpetual Casino Cruise (∞).',
    icon: '🎰',
    rewardFunds: 5000,
  },
];
