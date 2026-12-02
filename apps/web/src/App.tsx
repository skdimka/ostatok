import { Navigate, Route, Routes } from 'react-router';
import { useMe } from './api/hooks';
import { pendingInvite, useActiveBudgetId } from './lib/activeBudget';
import { InvitePage, RememberInvite } from './pages/InvitePage';
import { SharedPage } from './pages/SharedPage';
import { SortPage } from './pages/SortPage';
import { AuthPage } from './pages/AuthPage';
import { Shell } from './components/Shell';
import { AccountsPage } from './pages/AccountsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { ReportsPage } from './pages/ReportsPage';
import { RulesPage } from './pages/RulesPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { ClosePage } from './pages/ClosePage';
import { GoalEditPage } from './pages/GoalEditPage';
import { GoalsPage } from './pages/GoalsPage';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { MorePage } from './pages/MorePage';
import { OnboardingPage } from './pages/OnboardingPage';
import { OperationsPage } from './pages/OperationsPage';
import { PeriodsPage } from './pages/PeriodsPage';
import { PeriodPage } from './pages/PeriodPage';
import { SheetSyncPage } from './pages/SheetSyncPage';
import { PlanPage } from './pages/PlanPage';
import { ProfilePage } from './pages/ProfilePage';

export function App() {
  const me = useMe();
  const activeId = useActiveBudgetId();

  if (me.isPending) {
    return (
      <div className="screen center" style={{ justifyContent: 'center', fontSize: 48 }}>
        🦔
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="screen center" style={{ justifyContent: 'center' }}>
        <p>Не удалось связаться с сервером</p>
        <button className="btn ghost" onClick={() => me.refetch()}>
          Повторить
        </button>
      </div>
    );
  }

  const user = me.data;
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage />} />
        <Route path="/invite/:token" element={<RememberInvite />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const personal = user.budgets.find((b) => b.kind === 'personal') ?? user.budgets[0];
  if (!personal) return <div className="screen center">Нет бюджета</div>;
  // Открытый бюджет: выбранный (если он ещё наш и настроен) или личный
  const chosen = user.budgets.find((b) => b.id === activeId && b.onboarded);
  const budget = chosen ?? personal;
  const invite = pendingInvite.get();

  return (
    <Routes>
      <Route
        path="/onboarding"
        element={<OnboardingPage budgetId={personal.id} initialName={user.user.name} />}
      />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route
        element={
          invite ? (
            <Navigate to={`/invite/${invite}`} replace />
          ) : budget.onboarded ? (
            <Shell key={budget.id} budgetId={budget.id} budgets={user.budgets} />
          ) : (
            <Navigate to="/onboarding" replace />
          )
        }
      >
        <Route path="/" element={<HomePage name={user.user.name} />} />
        <Route path="/plan" element={<PlanPage />} />
        <Route path="/period" element={<PeriodPage />} />
        <Route path="/sheet-sync" element={<SheetSyncPage />} />
        <Route path="/operations" element={<OperationsPage />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/more" element={<MorePage />} />
        <Route path="/periods" element={<PeriodsPage />} />
        <Route path="/categories" element={<CategoriesPage />} />
        <Route path="/rules" element={<RulesPage />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/import" element={<ImportPage />} />
        <Route path="/sort" element={<SortPage />} />
        <Route path="/shared" element={<SharedPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/goals" element={<GoalsPage />} />
        <Route path="/goals/new" element={<GoalEditPage />} />
        <Route path="/goals/:id" element={<GoalEditPage />} />
        <Route path="/close" element={<ClosePage />} />
        <Route
          path="/profile"
          element={
            <ProfilePage name={user.user.name} email={user.user.email} timezone={budget.timezone} />
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
