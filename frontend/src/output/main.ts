import type { Role } from "../playback/protocol";
import { OutputPlayer } from "./player";

new OutputPlayer(document.getElementById("stage")!, new URLSearchParams(location.search).get("role") as Role);
