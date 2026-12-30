import { NavLink } from 'react-router-dom';
import { IconBookmark, IconDigest, IconInbox, IconNews, IconSettings, IconShield } from '../icons';

/** With News on, it takes the Senders spot: Senders sits in Settings, which carries its count. */
export function TabBar({ pendingSenders, showReview, showNews }: { pendingSenders: number; showReview: boolean; showNews: boolean }) {
  const badge = pendingSenders > 0 && <span className="tabbar__badge">{pendingSenders}</span>;
  return (
    <nav className="tabbar" aria-label="Main">
      <NavLink to="/" end>
        <IconInbox />
        Inbox
      </NavLink>
      {showNews && (
        <NavLink to="/news">
          <IconNews />
          News
        </NavLink>
      )}
      {showReview && (
        <NavLink to="/review">
          <IconDigest />
          Review
        </NavLink>
      )}
      <NavLink to="/saved">
        <IconBookmark />
        Saved
      </NavLink>
      {!showNews && (
        <NavLink to="/senders">
          <IconShield />
          Senders
          {badge}
        </NavLink>
      )}
      <NavLink to="/settings">
        <IconSettings />
        Settings
        {showNews && badge}
      </NavLink>
    </nav>
  );
}
