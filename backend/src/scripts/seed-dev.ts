/**
 * Creates a small, clearly-labelled development workspace so the UI has
 * something to render while you build against it.
 *
 * Refuses to run when NODE_ENV=production: sample people and sample messages
 * must never reach a real workspace.
 *
 *   npm run seed:dev
 */
import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { env } from "../config/env.js";
import { User, hashPassword } from "../models/User.js";
import { UserSettings } from "../models/UserSettings.js";
import { Workspace } from "../models/Workspace.js";
import { WorkspaceMember } from "../models/WorkspaceMember.js";
import { Channel } from "../models/Channel.js";
import { ChannelMember } from "../models/ChannelMember.js";
import { Team } from "../models/Team.js";
import { Task } from "../models/Task.js";

const PASSWORD = "auraclave123";

async function main() {
  if (env.isProduction) {
    throw new Error("Refusing to seed sample data with NODE_ENV=production.");
  }

  await connectDatabase();

  const people = [
    { email: "owner@auraclave.dev", fullName: "Dev Owner", title: "Founder" },
    { email: "admin@auraclave.dev", fullName: "Dev Admin", title: "Engineering Lead" },
    { email: "member@auraclave.dev", fullName: "Dev Member", title: "Engineer" }
  ];

  const users = [];
  for (const person of people) {
    let user = await User.findOne({ email: person.email });
    if (!user) {
      user = await User.create({
        ...person,
        passwordHash: await hashPassword(PASSWORD),
        emailVerified: true
      });
      await UserSettings.create({ user: user._id });
    }
    users.push(user);
  }

  const [owner, admin, member] = users;

  let workspace = await Workspace.findOne({ slug: "auraclave-dev" });
  if (!workspace) {
    workspace = await Workspace.create({
      name: "AuraClave Dev",
      slug: "auraclave-dev",
      description: "Local development workspace",
      owner: owner._id
    });
  }

  for (const [user, role] of [
    [owner, "owner"],
    [admin, "admin"],
    [member, "member"]
  ] as const) {
    await WorkspaceMember.findOneAndUpdate(
      { workspace: workspace._id, user: user._id },
      { $setOnInsert: { workspace: workspace._id, user: user._id, role, joinedAt: new Date() } },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  for (const name of ["general", "engineering", "design"]) {
    let channel = await Channel.findOne({ workspace: workspace._id, name });
    if (!channel) {
      channel = await Channel.create({
        workspace: workspace._id,
        name,
        topic: `${name} discussion`,
        visibility: "public",
        createdBy: owner._id
      });
    }
    for (const user of users) {
      await ChannelMember.findOneAndUpdate(
        { channel: channel._id, user: user._id },
        {
          $setOnInsert: {
            channel: channel._id,
            workspace: workspace._id,
            user: user._id,
            role: String(user._id) === String(owner._id) ? "owner" : "member"
          }
        },
        { upsert: true, setDefaultsOnInsert: true }
      );
    }
  }

  await Team.findOneAndUpdate(
    { workspace: workspace._id, name: "Platform" },
    {
      $setOnInsert: {
        workspace: workspace._id,
        name: "Platform",
        description: "Core platform team",
        visibility: "public",
        createdBy: owner._id,
        members: users.map((user) => user._id)
      }
    },
    { upsert: true, setDefaultsOnInsert: true }
  );

  const taskCount = await Task.countDocuments({ workspace: workspace._id });
  if (taskCount === 0) {
    await Task.insertMany([
      {
        workspace: workspace._id,
        title: "Wire the dashboard to the real API",
        status: "in_progress",
        priority: "high",
        assignees: [admin._id],
        createdBy: owner._id,
        source: "manual"
      },
      {
        workspace: workspace._id,
        title: "Review notification preferences copy",
        status: "todo",
        priority: "low",
        assignees: [member._id],
        createdBy: owner._id,
        source: "manual"
      }
    ]);
  }

  console.log("Seeded development workspace 'AuraClave Dev'.");
  console.log("Sign in with any of these, password:", PASSWORD);
  for (const person of people) console.log(`  ${person.email}`);
  console.log("\nNo messages, meetings or AI summaries are seeded: those should be real.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => void disconnectDatabase());
