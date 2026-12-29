import { Link } from "react-router-dom";
import Brand from "./Brand.jsx";

export default function AccountLayout({ footer, guide, children }) {
  return (
    <main className="account-page">
      <header className="account-header">
        <Link to="/welcome" aria-label="Catch Up home"><Brand /></Link>
      </header>
      <div className={guide ? "account-grid account-grid--with-guide" : "account-grid"}>
        <section className="auth-card" aria-labelledby="auth-heading">
          {children}
          {footer && <div className="account-footer">{footer}</div>}
        </section>
        {guide}
      </div>
    </main>
  );
}
