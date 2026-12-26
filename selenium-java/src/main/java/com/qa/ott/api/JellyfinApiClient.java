package com.qa.ott.api;

import com.qa.ott.config.ConfigReader;
import io.restassured.response.Response;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static io.restassured.RestAssured.given;

/**
 * Jellyfin 12.4 rejects both the legacy X-Emby-Token header and api_key
 * query param on this install (confirmed live) -- every call, including the
 * initial login itself, must carry a MediaBrowser-scheme Authorization
 * header; only the Token attribute differs between an API-key call and a
 * logged-in user call.
 */
public class JellyfinApiClient {

    private final String baseUrl;
    private final String adminToken;

    public JellyfinApiClient() {
        this.baseUrl = ConfigReader.baseUrl();
        this.adminToken = ConfigReader.adminApiKey();
    }

    private static String authHeader(String token) {
        return "MediaBrowser Client=\"ott-automation-framework\", Device=\"qa-runner\", DeviceId=\"qa-runner-001\", Version=\"1.0.0\", Token=\"" + token + "\"";
    }

    private static String bareAuthHeader() {
        return "MediaBrowser Client=\"ott-automation-framework\", Device=\"qa-runner\", DeviceId=\"qa-runner-001\", Version=\"1.0.0\"";
    }

    public String getMoviesLibraryId() {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .get("/Library/VirtualFolders");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("GET /Library/VirtualFolders failed: " + res.statusCode());
        }
        List<Map<String, Object>> folders = res.jsonPath().getList("$");
        String libraryName = ConfigReader.moviesLibraryName();
        for (Map<String, Object> folder : folders) {
            if (libraryName.equals(folder.get("Name"))) {
                return (String) folder.get("ItemId");
            }
        }
        throw new IllegalStateException("Library \"" + libraryName + "\" not found");
    }

    /** The real scan a production server runs on a schedule or admin trigger -- confirmed live to both add newly-dropped files and remove catalogue entries for files that disappeared. */
    public void refreshLibrary() {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .post("/Library/Refresh");
        if (res.statusCode() != 204) {
            throw new IllegalStateException("POST /Library/Refresh failed: " + res.statusCode());
        }
    }

    public boolean movieExists(String name) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .get("/Items?searchTerm=" + name.replace(" ", "%20") + "&IncludeItemTypes=Movie&Recursive=true");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("GET /Items failed: " + res.statusCode());
        }
        List<Map<String, Object>> items = res.jsonPath().getList("Items");
        for (Map<String, Object> item : items) {
            if (name.equals(item.get("Name"))) return true;
        }
        return false;
    }

    /** Admin-provisions a new account -- Jellyfin has no self-service registration (confirmed live, no public signup route exists). */
    public String createUser(String name, String password) {
        Response createRes = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .contentType("application/json")
                .body(Map.of("Name", name))
                .post("/Users/New");
        if (createRes.statusCode() != 200) {
            throw new IllegalStateException("POST /Users/New failed: " + createRes.statusCode());
        }
        String userId = createRes.jsonPath().getString("Id");

        // Admin can set a brand-new user's password without supplying CurrentPw -- confirmed live (204).
        Response pwRes = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .contentType("application/json")
                .body(Map.of("ResetPassword", false, "CurrentPw", "", "NewPw", password))
                .post("/Users/" + userId + "/Password");
        if (pwRes.statusCode() != 204) {
            throw new IllegalStateException("POST /Users/" + userId + "/Password failed: " + pwRes.statusCode());
        }

        return userId;
    }

    public static class JellyfinUser {
        public final String id;
        public final String name;
        public final String accessToken;

        public JellyfinUser(String id, String name, String accessToken) {
            this.id = id;
            this.name = name;
            this.accessToken = accessToken;
        }
    }

    public JellyfinUser loginAs(String username, String password) {
        return loginAs(username, password, "qa-runner-001");
    }

    public JellyfinUser loginAs(String username, String password, String deviceId) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", "MediaBrowser Client=\"ott-automation-framework\", Device=\"qa-runner\", DeviceId=\"" + deviceId + "\", Version=\"1.0.0\"")
                .contentType("application/json")
                .body(Map.of("Username", username, "Pw", password))
                .post("/Users/AuthenticateByName");
        if (res.statusCode() != 200) {
            JellyfinApiException ex = new JellyfinApiException("POST /Users/AuthenticateByName failed: " + res.statusCode());
            ex.statusCode = res.statusCode();
            throw ex;
        }
        String userId = res.jsonPath().getString("User.Id");
        String name = res.jsonPath().getString("User.Name");
        String accessToken = res.jsonPath().getString("AccessToken");
        return new JellyfinUser(userId, name, accessToken);
    }

    public static class JellyfinApiException extends RuntimeException {
        public int statusCode;

        public JellyfinApiException(String message) {
            super(message);
        }
    }

    /**
     * Ends a session explicitly -- the counterpart to MaxActiveSessions: a
     * session only frees its slot on logout, not merely by going idle
     * (confirmed live: a second device's login attempt kept 403ing until the
     * first device's token called this).
     */
    public void logout(String token, String deviceId) {
        given()
                .baseUri(baseUrl)
                .header("Authorization", "MediaBrowser Client=\"ott-automation-framework\", Device=\"qa-runner\", DeviceId=\"" + deviceId + "\", Version=\"1.0.0\", Token=\"" + token + "\"")
                .post("/Sessions/Logout");
    }

    /**
     * Jellyfin enforces this natively and for real: a second device's login
     * attempt while the limit is already met returns a genuine 403
     * (confirmed live), not merely a UI-level warning. 0 means unlimited
     * (confirmed live: new users default to 0).
     */
    @SuppressWarnings("unchecked")
    public void setMaxActiveSessions(String userId, int max) {
        Response getRes = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .get("/Users/" + userId);
        if (getRes.statusCode() != 200) {
            throw new IllegalStateException("GET /Users/" + userId + " failed: " + getRes.statusCode());
        }
        Map<String, Object> policy = new HashMap<>(getRes.jsonPath().getMap("Policy"));
        policy.put("MaxActiveSessions", max);

        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .contentType("application/json")
                .body(policy)
                .post("/Users/" + userId + "/Policy");
        if (res.statusCode() != 204) {
            throw new IllegalStateException("POST /Users/" + userId + "/Policy failed: " + res.statusCode());
        }
    }

    /**
     * Homestead sub-profiles are real, separate Jellyfin users (confirmed
     * live via GET /Users/{profileUserId} returning a normal user record
     * named "<master>_<profileName>"), with native Policy.MaxParentalRating
     * / BlockUnratedItems actually enforced by Jellyfin itself -- not a
     * Homestead-only cosmetic filter. maxParentalRatingScore must be the
     * rating's numeric score as a string (e.g. "0" for G/TV-G, "10" for
     * PG/TV-PG) -- the label itself ("G", "PG") 400s with "That isn't an
     * age limit." (confirmed live); GET /plugins/homestead/ratings lists
     * the score-to-label mapping. Homestead's own endpoints require a real
     * user's session token, not the admin API key (confirmed live: 401
     * with the key).
     */
    public String createHomesteadSubProfile(String masterToken, String profileName, String maxParentalRatingScore, List<String> enabledFolderIds) {
        Map<String, Object> body = new HashMap<>();
        body.put("ProfileName", profileName);
        body.put("ProfileType", "Restricted");
        body.put("MaxParentalRating", maxParentalRatingScore);
        body.put("EnabledFolders", enabledFolderIds);

        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(masterToken))
                .contentType("application/json")
                .body(body)
                .post("/plugins/homestead/create");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("POST /plugins/homestead/create failed: " + res.statusCode() + " " + res.asString());
        }
        return res.jsonPath().getString("ProfileUserId");
    }

    /**
     * Mirrors the real UI's User Menu -> "Switch Profile" -> click a
     * profile card flow (confirmed live), returning a fresh access token
     * scoped to that profile rather than the master's.
     */
    public String switchHomesteadProfile(String masterToken, String profileId) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(masterToken))
                .contentType("application/json")
                .body(Map.of("ProfileId", profileId))
                .post("/plugins/homestead/switch");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("POST /plugins/homestead/switch failed: " + res.statusCode());
        }
        return res.jsonPath().getString("ActiveProfileToken");
    }

    public List<String> getVisibleMovieNames(String token) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(token))
                .get("/Items?IncludeItemTypes=Movie&Recursive=true");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("GET /Items failed: " + res.statusCode());
        }
        List<Map<String, Object>> items = res.jsonPath().getList("Items");
        List<String> names = new ArrayList<>();
        for (Map<String, Object> item : items) {
            names.add((String) item.get("Name"));
        }
        return names;
    }

    /**
     * Jellyfin has no concept of a paid plan -- this models what a real
     * billing webhook would do on subscribe/cancel: flip the user's real
     * library-access policy. /Users/{id}/Policy validates the FULL policy
     * object and 400s if AuthenticationProviderId / PasswordResetProviderId
     * are omitted (confirmed live), so this reads the policy back from
     * GET /Users/{id} first rather than sending a partial patch.
     */
    @SuppressWarnings("unchecked")
    public void setLibraryAccess(String userId, List<String> enabledFolderIds) {
        Response getRes = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .get("/Users/" + userId);
        if (getRes.statusCode() != 200) {
            throw new IllegalStateException("GET /Users/" + userId + " failed: " + getRes.statusCode());
        }
        Map<String, Object> policy = new HashMap<>(getRes.jsonPath().getMap("Policy"));
        policy.put("EnableAllFolders", false);
        policy.put("EnabledFolders", new ArrayList<>(enabledFolderIds));

        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .contentType("application/json")
                .body(policy)
                .post("/Users/" + userId + "/Policy");
        if (res.statusCode() != 204) {
            throw new IllegalStateException("POST /Users/" + userId + "/Policy failed: " + res.statusCode());
        }
    }

    public List<String> getVisibleLibraries(JellyfinUser user) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(user.accessToken))
                .get("/Users/" + user.id + "/Views");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("GET /Users/" + user.id + "/Views failed: " + res.statusCode());
        }
        List<Map<String, Object>> items = res.jsonPath().getList("Items");
        List<String> names = new ArrayList<>();
        for (Map<String, Object> item : items) {
            names.add((String) item.get("Name"));
        }
        return names;
    }

    public List<Map<String, Object>> getSessionsForUser(String userId) {
        Response res = given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .get("/Sessions");
        if (res.statusCode() != 200) {
            throw new IllegalStateException("GET /Sessions failed: " + res.statusCode());
        }
        List<Map<String, Object>> sessions = res.jsonPath().getList("$");
        List<Map<String, Object>> matching = new ArrayList<>();
        for (Map<String, Object> session : sessions) {
            if (userId.equals(session.get("UserId"))) {
                matching.add(session);
            }
        }
        return matching;
    }

    public void deleteUser(String userId) {
        given()
                .baseUri(baseUrl)
                .header("Authorization", authHeader(adminToken))
                .delete("/Users/" + userId);
    }
}
