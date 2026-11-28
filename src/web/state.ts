import type { ServerConfig } from "./api.js";
import type { MeResponse } from "../../shared/types.js";

export const state: {
  cfg: ServerConfig | null;
  me: MeResponse | null;
} = {
  cfg: null,
  me: null,
};
