import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import Home from "./pages/Home";
import Auth from "./pages/Auth";
import Setup from "./pages/Setup";
import Protected from "./components/Protected";
import NotFoundPage from "./pages/NotFoundPage";

/**
 * Routes are split at two boundaries that matter for load time:
 *
 *  - The meeting room pulls in the LiveKit SDK, which is the single largest
 *    dependency. Someone landing on the marketing or sign-in page should not
 *    download it.
 *  - The signed-in shell and its pages are only needed after sign-in.
 */
const AppShell = lazy(() => import("./components/layout/AppShell"));
const MeetingPage = lazy(() => import("./pages/Meeting"));
const WatchPage = lazy(() => import("./pages/Watch"));

const HomePage = lazy(() => import("./pages/app/HomePage"));
const ActivityPage = lazy(() => import("./pages/app/ActivityPage"));
const PlatformPage = lazy(() => import("./pages/app/PlatformPage"));
const ChatPage = lazy(() => import("./pages/app/ChatPage"));
const TeamsPage = lazy(() => import("./pages/app/TeamsPage"));
const ChannelsPage = lazy(() => import("./pages/app/ChannelsPage"));
const MeetingsPage = lazy(() => import("./pages/app/MeetingsPage"));
const CalendarPage = lazy(() => import("./pages/app/CalendarPage"));
const MeetingHistoryPage = lazy(() => import("./pages/app/MeetingHistoryPage"));
const TasksPage = lazy(() => import("./pages/app/TasksPage"));
const FilesPage = lazy(() => import("./pages/app/FilesPage"));
const AssistantPage = lazy(() => import("./pages/app/AssistantPage"));
const SearchPage = lazy(() => import("./pages/app/SearchPage"));
const SettingsPage = lazy(() => import("./pages/app/SettingsPage"));

const InvitePage = lazy(() => import("./pages/InvitePage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const VerifyEmailPage = lazy(() => import("./pages/VerifyEmailPage"));

function RouteFallback() {
  return (
    <div className="loading-screen">
      <LoaderCircle className="spin" /> Loading…
    </div>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* Public */}
        <Route path="/" element={<Home />} />
        <Route path="/auth" element={<Auth />} />
        <Route path="/setup" element={<Setup />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />

        {/* Accepting an invitation needs a signed-in account to attach it to. */}
        <Route
          path="/invite"
          element={
            <Protected>
              <InvitePage />
            </Protected>
          }
        />

        {/* The application shell and its thirteen destinations. */}
        <Route
          path="/app"
          element={
            <Protected>
              <AppShell />
            </Protected>
          }
        >
          <Route index element={<HomePage />} />
          <Route path="activity" element={<ActivityPage />} />
          <Route path="chat" element={<ChatPage />} />
          <Route path="teams" element={<TeamsPage />} />
          <Route path="channels" element={<ChannelsPage />} />
          <Route path="meetings" element={<MeetingsPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="history" element={<MeetingHistoryPage />} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="files" element={<FilesPage />} />
          <Route path="assistant" element={<AssistantPage />} />
          <Route path="platform" element={<PlatformPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>

        {/* The meeting room is full-screen and outside the shell. */}
        <Route
          path="/meeting/:roomName"
          element={
            <Protected>
              <MeetingPage />
            </Protected>
          }
        />

        {/* View-only stream. Deliberately not wrapped in Protected: the watch
            key in the URL is the credential, so someone without an account can
            open it. */}
        <Route path="/watch/:roomName" element={<WatchPage />} />

        {/* Pre-2.0 links. */}
        <Route path="/dashboard" element={<Navigate to="/app" replace />} />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
