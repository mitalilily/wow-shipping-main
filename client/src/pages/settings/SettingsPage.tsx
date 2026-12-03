import { useState } from "react";
import { Search, ChevronRight, Building2 } from "lucide-react";
import { Link } from "react-router-dom";
import { sellerSettingsGroups } from "./sellerSettingsGroups";
export function SettingsPage() {
  const [search, setSearch] = useState("");
  const groups = sellerSettingsGroups;
  const visible = groups
    .map((g) => ({
      ...g,
      items: g.items
        .filter((i): i is NonNullable<typeof i> => !!i)
        .filter((i) =>
          `${i.title} ${i.description} ${g.title}`
            .toLowerCase()
            .includes(search.toLowerCase()),
        ),
    }))
    .filter((g) => g.items.length);
  return (
    <div className="seller-settings">
      <div className="seller-page-heading">
        <h1>Settings</h1>
        <label className="seller-settings-search">
          <Search size={16} />
          <input
            aria-label="Search settings"
            placeholder="Search for any setting or feature"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      {visible.map((g) => (
        <section className="seller-settings-group" key={g.title}>
          <h2>
            <Building2 size={22} />
            {g.title.toUpperCase()}
          </h2>
          <div className="seller-settings-grid">
            {g.items.map((i) => (
              <Link key={i.href} to={i.href}>
                <div>
                  <strong>{i.title}</strong>
                  <p>{i.description}</p>
                </div>
                <ChevronRight />
              </Link>
            ))}
          </div>
        </section>
      ))}
      {!visible.length && (
        <div className="seller-empty">
          <p>No settings match your search.</p>
        </div>
      )}
    </div>
  );
}
