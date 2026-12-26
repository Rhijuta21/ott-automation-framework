package com.qa.ott.testdata;

import java.util.concurrent.atomic.AtomicInteger;

public final class AccountFactory {

    private static final AtomicInteger COUNTER = new AtomicInteger();

    private AccountFactory() {}

    /** Jellyfin usernames may contain - _ ' . @ + and spaces, and cannot begin/end with a space (confirmed live via the Add User form). */
    public static Account randomAccount() {
        String suffix = System.currentTimeMillis() + "_" + COUNTER.incrementAndGet();
        return new Account("qa_user_" + suffix, "QaPass_" + suffix + "!");
    }

    public static String randomProfileName() {
        return "Kiddo_" + System.currentTimeMillis() + "_" + COUNTER.incrementAndGet();
    }
}
