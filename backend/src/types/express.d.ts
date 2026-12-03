import type { IUser } from "../models/User.js";
import type { WorkspaceRole } from "./roles.js";
import type { IWorkspace } from "../models/Workspace.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      user?: IUser;
      /** Set by requireWorkspaceRole, after membership has been verified. */
      workspace?: IWorkspace;
      workspaceRole?: WorkspaceRole;
    }
  }
}

export {};
