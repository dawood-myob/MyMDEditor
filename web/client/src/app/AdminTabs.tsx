import { NavLink } from 'react-router-dom';
import { IconSparkles, IconUsers } from './ui/icons';

/** Section switcher shared by the company-admin pages. */
export function AdminTabs() {
  return (
    <nav className="app-admin-tabs" aria-label="Company administration">
      <NavLink to="/admin/users" className="app-admin-tab">
        <IconUsers size={15} /> Users
      </NavLink>
      <NavLink to="/admin/ai" className="app-admin-tab">
        <IconSparkles size={15} /> AI Assistant
      </NavLink>
    </nav>
  );
}
