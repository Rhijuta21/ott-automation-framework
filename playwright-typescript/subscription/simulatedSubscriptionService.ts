/**
 * Jellyfin has no billing concept at all (confirmed live: no plan/payment
 * entities anywhere in its API) -- this is a 100% test-side stand-in for a
 * subscription provider, mirroring the simulated-OTP pattern used in the
 * banking project. The real integration point is JellyfinApiClient.setLibraryAccess,
 * which is what a genuine billing webhook would call on subscribe/cancel.
 */
export type PlanTier = 'free' | 'premium';

export class SimulatedSubscriptionService {
  private readonly plans = new Map<string, PlanTier>();

  subscribe(userId: string, tier: PlanTier): void {
    this.plans.set(userId, tier);
  }

  cancel(userId: string): void {
    this.plans.set(userId, 'free');
  }

  currentTier(userId: string): PlanTier {
    return this.plans.get(userId) ?? 'free';
  }

  isPremium(userId: string): boolean {
    return this.currentTier(userId) === 'premium';
  }
}
