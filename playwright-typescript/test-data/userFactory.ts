export interface NewAccount {
  username: string;
  password: string;
}

let counter = 0;

/** Jellyfin usernames may contain - _ ' . @ + and spaces, and cannot begin/end with a space (confirmed live via the Add User form). */
export function randomAccount(): NewAccount {
  counter += 1;
  const suffix = `${Date.now()}_${counter}`;
  return {
    username: `qa_user_${suffix}`,
    password: `QaPass_${suffix}!`,
  };
}

export function randomProfileName(): string {
  counter += 1;
  return `Kiddo_${Date.now()}_${counter}`;
}
