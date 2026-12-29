export type User = {
  id: number;
  email: string;
  role: "viewer" | "admin";
  full_name: string;
  phone: string;
  notify_enabled: boolean;
  hide_qr: boolean;
  hide_history: boolean;
};

const base = "/api/v1/auth/";
let access = "";
let activeUser: number | undefined;
let refreshing: Promise<boolean> | undefined;

async function request(
  path: string,
  method: string,
  body?: unknown,
  token?: string,
  key?: string,
) {
  const headers = new Headers();
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  if (key) headers.set("Idempotency-Key", key);
  if (token) headers.set("Authorization", "Bearer " + token);
  try {
    return await fetch(
      /^(admin\/|tickets\/|orders$|holds)/.test(path)
        ? "/api/v1/" + path
        : base + path,
      {
        method,
        headers,
        signal: key ? AbortSignal.timeout(12000) : undefined,
        body: body instanceof FormData ? body : JSON.stringify(body),
        cache: "no-store",
      },
    );
  } catch {
    throw new Error("Не удалось подключиться к серверу. Проверьте соединение.");
  }
}

function check(response: Response) {
  if (response.ok) return;
  const messages: Record<number, string> = {
    401: "Проверьте почту и пароль.",
    403: "Неверный текущий пароль.",
    409: "Этот адрес уже зарегистрирован.",
    422: "Проверьте введённые данные.",
    429: "Слишком много запросов. Повторите через минуту.",
  };
  throw new Error(
    messages[response.status] ?? "Сервис временно недоступен. Повторите позже.",
  );
}

async function rotate() {
  const response = await request("refresh", "POST");
  if (response.status === 401) {
    access = "";
    return false;
  }
  check(response);
  const next = (await response.json()).access_token;
  if (activeUser !== undefined) {
    const account = await request("me", "GET", undefined, next);
    check(account);
    if ((await account.json()).id !== activeUser) {
      access = "";
      throw new Error("Аккаунт изменился в другой вкладке. Обновите страницу.");
    }
  }
  access = next;
  return true;
}

function renew() {
  refreshing ??= (
    navigator.locks
      ? Promise.resolve(navigator.locks.request("cinema-refresh", rotate))
      : rotate()
  ).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

async function authorized(
  path: string,
  method: string,
  body?: unknown,
  key?: string,
) {
  if (!access && !(await renew())) return null;
  const sent = access;
  let r = await request(path, method, body, sent, key);
  if (r.status === 401) {
    if (sent === access && !(await renew())) return null;
    r = await request(path, method, body, access, key);
  }
  if (r.status === 401) return null;
  if (
    !r.ok &&
    /^(admin\/(orders|cancellations)|tickets\/|orders|holds)/.test(path)
  ) {
    const reason = await r.json().catch(() => null);
    throw Object.assign(new Error(reason?.error ?? "Ошибка заказа."), {
      status: r.status,
      code: reason?.code,
    });
  }
  if (path.startsWith("admin/") && !r.ok) {
    if (
      !path.startsWith("admin/movies") &&
      (r.status === 409 || r.status === 422)
    ) {
      throw new Error((await r.json()).error);
    }
    const messages: Record<number, string> = {
      403: "Доступ только для администратора.",
      409: "Карточку уже изменили. Вернитесь к списку и откройте её заново.",
      413: "Превышен размер файла.",
      415: "Неподдерживаемый формат постера или трейлера.",
      422: "Проверьте название, описание, жанры и ссылку на трейлер.",
    };
    if (messages[r.status]) throw new Error(messages[r.status]);
  }
  check(r);
  return r;
}

export async function ticketAPI<T>(
  path: string,
  method = "GET",
  body?: unknown,
  key?: string,
): Promise<T> {
  const response = await authorized(path, method, body, key);
  if (!response) throw new Error("Войдите в аккаунт заново.");
  return response.status === 204 ? (undefined as T) : response.json();
}

export async function scheduleAPI<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const r = await authorized("admin/" + path, method, body);
  if (!r) throw new Error("Сессия истекла. Войдите снова.");
  return r.json();
}

export async function adminMovies<T>(id?: number, data?: FormData): Promise<T> {
  const response = await authorized(
    "admin/movies" + (id ? "/" + id : ""),
    data ? (id ? "PUT" : "POST") : "GET",
    data,
  );
  if (!response) throw new Error("Сессия истекла. Войдите снова.");
  return response.json();
}

export async function session(): Promise<User | null> {
  const r = await authorized("me", "GET");
  const user = r ? await r.json() : null;
  activeUser = user?.id;
  return user;
}

export async function enter(form: FormData, register: boolean) {
  const credentials = {
    email: form.get("email"),
    password: form.get(register ? "new_password" : "password"),
  };
  if (register) {
    check(
      await request("register", "POST", {
        ...credentials,
        consent_pd: form.has("consent"),
      }),
    );
  }
  const r = await request("login", "POST", credentials);
  check(r);
  access = (await r.json()).access_token;
  activeUser = undefined;
}

export async function saveProfile(form: FormData): Promise<User> {
  const r = await authorized("me", "PATCH", {
    full_name: form.get("full_name"),
    phone: form.get("phone"),
    hide_qr: form.has("hide_qr"),
    hide_history: form.has("hide_history"),
  });
  if (!r) throw new Error("Сессия истекла. Войдите снова.");
  return r.json();
}

export async function changePassword(form: FormData) {
  const current_password = form.get("current_password");
  const new_password = form.get("new_password");
  if (current_password === new_password)
    throw new Error("Новый пароль должен отличаться от текущего.");
  if (new_password !== form.get("confirm"))
    throw new Error("Пароли не совпадают.");
  const r = await authorized("password", "POST", {
    current_password,
    new_password,
  });
  if (!r) throw new Error("Сессия истекла. Войдите снова.");
  access = "";
  activeUser = undefined;
}

export async function logout() {
  check(await request("logout", "POST"));
  access = "";
  activeUser = undefined;
}
