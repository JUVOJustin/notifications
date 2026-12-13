import { env } from "cloudflare:workers";

import { d1 } from "../src/d1.js";
import { behavior } from "./behavior.js";

behavior("D1", () => d1(env.DB));
