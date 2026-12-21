/**
 * Online play is switched off until the relay has been tested end to end.
 * While false, the main menu shows no Online tab and a ?room= invite link
 * no longer opens the lobby. The client, bridge, lobby and server code are
 * kept as they are, so turning this back on is the only change needed.
 */
export const ONLINE_PLAY = false;
