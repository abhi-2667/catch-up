import { Link } from "react-router-dom";
import AppFooter from "./AppFooter.jsx";
import Brand from "./Brand.jsx";

export default function AccountLayout({ footer, guide, children }) {
  return (
    <div className="account-page">
      <header className="account-header">
        <Link to="/welcome" aria-label="Catch Up home"><Brand /></Link>
      </header>
      <main className={guide ? "account-grid account-grid--with-guide" : "account-grid"}>
        <section className="auth-card" aria-labelledby="auth-heading">
          {children}
          {footer && <div className="account-footer">{footer}</div>}
        </section>
        {guide}
      </main>
      <AppFooter
        className="account-app-footer"
        innerClassName={`${guide ? "max-w-[49rem]" : "max-w-[28rem]"} px-0`}
      />
    </div>
  );
}
