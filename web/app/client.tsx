"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, ReactNode, FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { enter, changePassword, saveProfile, type User } from "./auth";

export function Provider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
        },
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function Form({
  save,
  children,
  title,
}: {
  save: (data: FormData) => Promise<void>;
  children: ReactNode;
  title: string;
}) {
  const [error, setError] = useState("");
  const [busy, wait] = useState(false);
  const [saved, setSaved] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    wait(true);
    setError("");
    setSaved(false);
    try {
      const data = new FormData(e.currentTarget);
      for (const [key, value] of data) {
        if (
          key.includes("password") &&
          typeof value === "string" &&
          (new TextEncoder().encode(value).length > 72 || !value.trim())
        )
          throw new Error(
            "Пароль должен содержать от 8 символов до 72 байт и не может состоять из пробелов.",
          );
      }
      await save(data);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      onChange={() => {
        setSaved(false);
        setError("");
      }}
      className="card stack"
    >
      {children}
      {error && <p role="alert">{error}</p>}
      {saved && <p role="status">Готово</p>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Подождите…" : title}
      </button>
    </form>
  );
}

function Password({
  name,
  label,
  fresh = false,
}: {
  name: string;
  label: string;
  fresh?: boolean;
}) {
  const [shown, toggle] = useState(false);
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      <div className="secret">
        <input
          id={name}
          required
          name={name}
          type={shown ? "text" : "password"}
          minLength={8}
          placeholder={fresh ? "От 8 символов" : "Введите пароль"}
          autoComplete={fresh ? "new-password" : "current-password"}
        />
        <button
          type="button"
          aria-label={shown ? "Скрыть пароль" : "Показать пароль"}
          aria-pressed={shown}
          onClick={() => toggle(!shown)}
        >
          {shown ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
    </div>
  );
}

export function Login({
  admin = false,
  done,
}: {
  admin?: boolean;
  done: () => Promise<void>;
}) {
  return (
    <>
      <Link className="back" href="/">
        <ArrowLeft size={16} /> К афише
      </Link>
      <section className={admin ? "narrow" : "forms"}>
        {(admin ? [false] : [false, true]).map((reg) => (
          <Form
            key={String(reg)}
            title={reg ? "Зарегистрироваться" : "Войти"}
            save={async (f) => {
              await enter(f, reg);
              await done();
            }}
          >
            <h1>
              {reg ? "Регистрация" : admin ? "Вход в админ-панель" : "Вход"}
            </h1>
            <label>
              Электронная почта
              <input
                required
                maxLength={255}
                name="email"
                type="email"
                placeholder="name@example.ru"
                autoComplete="username"
              />
            </label>
            <Password
              name={reg ? "new_password" : "password"}
              label="Пароль"
              fresh={reg}
            />
            {reg && (
              <label className="check">
                <input required type="checkbox" name="consent" /> Согласен на
                обработку персональных данных
              </label>
            )}
          </Form>
        ))}
      </section>
      <Link
        className="outline-btn alternate"
        href={admin ? "/login" : "/admin"}
      >
        {admin ? "Вернуться ко входу" : "Вход в админ-панель"}
      </Link>
    </>
  );
}

export function Profile({
  user,
  update,
  changed,
}: {
  user: User;
  update: (user: User) => void;
  changed: () => void;
}) {
  return (
    <section className="forms">
      <Form title="Сохранить" save={async (f) => update(await saveProfile(f))}>
        <h1>Профиль</h1>
        <label>
          Электронная почта
          <input type="email" readOnly value={user.email} />
        </label>
        <label>
          Имя
          <input
            name="full_name"
            autoComplete="name"
            maxLength={150}
            defaultValue={user.full_name}
          />
        </label>
        <label>
          Телефон
          <input
            type="tel"
            autoComplete="tel"
            pattern="[+]?[0-9]{7,15}"
            title="От 7 до 15 цифр, можно с плюсом в начале"
            name="phone"
            defaultValue={user.phone}
          />
        </label>
        <h2>Приватность</h2>
        <label className="check">
          <input type="checkbox" name="hide_qr" defaultChecked={user.hide_qr} />{" "}
          Скрывать QR до нажатия
        </label>
        <label className="check">
          <input
            type="checkbox"
            name="hide_history"
            defaultChecked={user.hide_history}
          />{" "}
          Открывать «Мои билеты» только с действующими заказами
        </label>
      </Form>
      <Form
        title="Сменить пароль"
        save={async (f) => {
          await changePassword(f);
          changed();
        }}
      >
        <h2>Смена пароля</h2>
        <Password name="current_password" label="Текущий пароль" />
        <Password name="new_password" label="Новый пароль" fresh />
        <Password name="confirm" label="Повторите пароль" fresh />
        <small>
          После смены пароля нужно будет войти заново на всех устройствах.
        </small>
      </Form>
    </section>
  );
}
