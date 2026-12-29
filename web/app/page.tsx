"use client";
import Skeleton from "./skeleton";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Moon, Play, Sun } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Login, Provider, Profile } from "./client";
import { session, logout, type User } from "./auth";
import Catalog from "./catalog";
import MovieAdmin from "./movie-admin";
import Schedule from "./schedule";
import ScheduleAdmin from "./schedule-admin";
import { Tickets, Scanner } from "./tickets";
import { Returns } from "./returns";
import Directory from "./directory";
import Analytics from "./analytics";

export default function Page() {
  return (
    <Provider>
      <Portal />
    </Provider>
  );
}

function Portal() {
  const path = usePathname();
  const router = useRouter();
  const cache = useQueryClient();
  const [message, notify] = useState("");
  const {
    data: user,
    isPending,
    error,
    refetch,
  } = useQuery({
    queryKey: ["session"],
    queryFn: session,
    staleTime: Infinity,
  });
  function update(value: User | null) {
    cache.setQueryData(["session"], value);
  }
  async function done() {
    const account = await session();
    if (!account) throw new Error("Не удалось восстановить сессию.");
    notify("");
    update(account);
    if (!admin && !showing && path !== "/tickets") router.replace("/account");
  }
  const admin =
    path === "/admin" ||
    path === "/admin/movies" ||
    path === "/admin/users" ||
    path === "/admin/audit" ||
    path === "/admin/schedule" ||
    path === "/admin/analytics" ||
    path === "/admin/scan" ||
    path === "/admin/returns";
  const movie = path.match(/^\/movies\/(\d+)$/);
  let content: React.ReactNode = <Catalog id={movie?.[1]} />;
  const showing = path.match(/^\/seats\/(\d+)$/);
  if (path === "/schedule" || showing)
    content = <Schedule id={showing?.[1]} user={user} done={done} />;
  else if (path !== "/" && !movie) {
    if (isPending) content = <Skeleton label="Загрузка…" />;
    else if (error)
      content = (
        <section role="alert">
          {error.message} <button onClick={() => refetch()}>Повторить</button>
        </section>
      );
    else if (!user) content = <Login admin={admin} done={done} />;
    else if (path === "/tickets")
      content = <Tickets key={user.id} user={user} />;
    else if (admin && user.role !== "admin")
      content = (
        <p role="alert">
          Доступ только для администратора. Выйдите, чтобы сменить аккаунт.
        </p>
      );
    else if (admin)
      content = (
        <>
          <nav className="row management" aria-label="Разделы управления">
            {Object.entries({
              "/admin": "Сводка",
              "/admin/analytics": "Аналитика",
              "/admin/movies": "Фильмы",
              "/admin/schedule": "Сеансы и залы",
              "/admin/scan": "Проверка QR",
              "/admin/returns": "Возвраты",
              "/admin/users": "Пользователи",
              "/admin/audit": "Журнал аудита",
            }).map(([href, name]) => (
              <Link
                key={href}
                href={href}
                aria-current={path === href ? "page" : undefined}
              >
                {name}
              </Link>
            ))}
          </nav>
          {path === "/admin/users" || path === "/admin/audit" ? (
            <Directory key={path + user.id} audit={path === "/admin/audit"} />
          ) : path === "/admin" ? (
            <Analytics key={"summary" + user.id} summary />
          ) : path === "/admin/analytics" ? (
            <Analytics key={user.id} />
          ) : path === "/admin/returns" ? (
            <Returns />
          ) : path === "/admin/scan" ? (
            <Scanner />
          ) : path === "/admin/movies" ? (
            <MovieAdmin key={user.id} userId={user.id} />
          ) : (
            <ScheduleAdmin key={user.id} userId={user.id} />
          )}
        </>
      );
    else
      content = (
        <>
          <Link className="back" href="/tickets">
            Мои билеты →
          </Link>
          <Profile
            key={user.id}
            user={user}
            update={update}
            changed={() => {
              update(null);
              notify("Пароль изменён. Войдите снова.");
            }}
          />
        </>
      );
  }
  return (
    <div className="site-layout">
      <header>
        <nav>
          <Link className="brand" href="/">
            <Play fill="currentColor" size={32} />
            СинемаХолл
          </Link>
          <Link aria-current={path === "/" ? "page" : undefined} href="/">
            Афиша
          </Link>
          <Link
            href="/schedule"
            aria-current={path === "/schedule" ? "page" : undefined}
          >
            Расписание
          </Link>
          {user?.role === "admin" && <Link href="/admin">Управление</Link>}
          {user?.role === "viewer" && <Link href="/tickets">Мои билеты</Link>}
          <span className="grow" />
          <button
            className="theme"
            aria-label="Сменить тему"
            onClick={() => {
              const dark = document.documentElement.classList.toggle("dark");
              localStorage.theme = dark ? "dark" : "light";
            }}
          >
            <Moon size={20} />
            <Sun size={20} />
          </button>
          <Link className="outline-btn" href={user ? "/account" : "/login"}>
            {user ? "Профиль" : "Войти"}
          </Link>
          {user && (
            <button
              onClick={async () => {
                try {
                  await logout();
                  update(null);
                  notify("");
                  router.replace("/login");
                } catch (err) {
                  notify((err as Error).message);
                }
              }}
            >
              Выйти
            </button>
          )}
        </nav>
      </header>
      <main>
        {message && <p role="status">{message}</p>}
        {content}
      </main>
    </div>
  );
}
