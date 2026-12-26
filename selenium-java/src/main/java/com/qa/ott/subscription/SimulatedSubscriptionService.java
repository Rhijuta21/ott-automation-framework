package com.qa.ott.subscription;

import java.util.HashMap;
import java.util.Map;

/**
 * Jellyfin has no billing concept at all (confirmed live: no plan/payment
 * entities anywhere in its API) -- this is a 100% test-side stand-in for a
 * subscription provider, mirroring the simulated-OTP pattern used in the
 * banking project. The real integration point is JellyfinApiClient#setLibraryAccess,
 * which is what a genuine billing webhook would call on subscribe/cancel.
 */
public class SimulatedSubscriptionService {

    public enum Tier { FREE, PREMIUM }

    private final Map<String, Tier> plans = new HashMap<>();

    public void subscribe(String userId, Tier tier) {
        plans.put(userId, tier);
    }

    public void cancel(String userId) {
        plans.put(userId, Tier.FREE);
    }

    public Tier currentTier(String userId) {
        return plans.getOrDefault(userId, Tier.FREE);
    }

    public boolean isPremium(String userId) {
        return currentTier(userId) == Tier.PREMIUM;
    }
}
