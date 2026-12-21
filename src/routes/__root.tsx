import { isBlackFridayActive, isStockClearanceActive, useBlackFridayActive, blackFridayPrice } from "@/lib/black-friday";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { CartProvider } from "@/lib/cart";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { Toaster } from "@/components/ui/sonner";
import { AdminHeader } from "@/components/admin-header";
import { FloatingDiscountWidget } from "@/components/floating-discount-widget";
import { CartSheet } from "@/components/cart-sheet";
import { AnalyticsObserver } from "@/components/analytics-observer";
import { recoverFromStaleServerFunction, recarregarComProtecao } from "@/lib/server-function-recovery";

const SUPABASE_PUBLIC_ORIGIN = "https://lxcgbrovdmpjatywweiv.supabase.co";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          A página que você procura não existe ou foi movida.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Voltar ao início
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const erro = error instanceof Error ? error : new Error(String(error));
  console.error(erro);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(erro, { boundary: "tanstack_root_error_component" });
  }, [erro]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Não foi possível carregar esta página
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Ocorreu um erro ao carregar a página. Tente novamente ou volte ao início.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tentar novamente
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Voltar ao início
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Saborosamente | Marmitas Congeladas Artesanais" },
      {
        name: "description",
        content:
          "Marmitas congeladas artesanais da Saborosamente: comida de verdade, porções equilibradas e entrega rápida.",
      },
      { name: "author", content: "Saborosamente" },
      { property: "og:title", content: "Saborosamente | Marmitas Congeladas Artesanais" },
      {
        property: "og:description",
        content:
          "Comida de verdade congelada no ponto certo. Escolha suas marmitas e receba em casa.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: "@saborosamente.sbs" },
      // PWA — permite instalar o painel como app
      { name: "theme-color", content: "#086e45" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "SaborosaMente" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      // preconnect ao Supabase storage para imagens carregarem mais rápido
      {
        rel: "preconnect",
        href: SUPABASE_PUBLIC_ORIGIN,
        crossOrigin: "anonymous",
      },
      { rel: "icon", href: "/favicon.png", type: "image/png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icon-app.jpg" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = router.state.location.pathname;
  const bfActive = useBlackFridayActive();
  const [isAdminPath, setIsAdminPath] = useState(false);
  const [isKitchenPath, setIsKitchenPath] = useState(false);
  const [isAccessPath, setIsAccessPath] = useState(false);
  const [isLoginPage, setIsLoginPage] = useState(false);
  const [mounted, setMounted] = useState(false);
  // Não sobrepor botões e formulários das etapas críticas de compra/acesso.
  const hideFloatingPurchaseWidget =
    pathname.startsWith("/checkout") ||
    pathname.startsWith("/pedido") ||
    pathname === "/auth" ||
    pathname === "/login";

  useEffect(() => {
    const publicPath = !/^\/(admin|cozinha|acesso)(?:[/-]|$)/.test(pathname);
    document.documentElement.classList.toggle("black-friday-preview", publicPath && bfActive);
    document.documentElement.classList.toggle("stock-clearance-preview", publicPath && bfActive && isStockClearanceActive());
    return () => document.documentElement.classList.remove("black-friday-preview", "stock-clearance-preview");
  }, [pathname, bfActive]);

  // Sincronizar admin/login path após mount para evitar hydration mismatch
  useEffect(() => {
    const admin = pathname.startsWith("/admin");
    const kitchen = pathname.startsWith("/cozinha");
    const login = pathname === "/admin-login" || pathname === "/cozinha-login" || pathname === "/acesso";
    setIsAdminPath(admin);
    setIsKitchenPath(kitchen);
    setIsAccessPath(pathname === "/acesso");
    setIsLoginPage(login);
    setMounted(true);
  }, [pathname]);

  // Se uma aba antiga tentar carregar um chunk que já não existe após um deploy,
  // recarrega uma única vez para buscar a versão atual do site.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const key = "saborosamente.chunk_reload_once";
    const onPreloadError = () => {
      if (sessionStorage.getItem(key) === "1") return;
      sessionStorage.setItem(key, "1");
      recarregarComProtecao();
    };
    window.addEventListener("vite:preloadError", onPreloadError as EventListener);
    const clearGuard = window.setTimeout(() => sessionStorage.removeItem(key), 10_000);
    return () => {
      window.removeEventListener("vite:preloadError", onPreloadError as EventListener);
      window.clearTimeout(clearGuard);
    };
  }, []);

  // Uma aba aberta durante um deploy pode tentar chamar um Server Function
  // cujo hash pertencia à versão anterior. Nesse caso recarregamos uma única
  // vez, evitando erro 500 visível ao usuário.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const originalFetch = window.fetch.bind(window);
    const reloadKey = "saborosamente.server_fn_reload_once";

    window.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await originalFetch(...args);
      try {
        const requestUrl =
          typeof args[0] === "string"
            ? args[0]
            : args[0] instanceof URL
              ? args[0].toString()
              : args[0]?.url ?? "";
        const isServerFunctionRequest =
          requestUrl.includes("/_serverFn/") || requestUrl.includes("/__server");
        if (response.status >= 500 && isServerFunctionRequest) {
          const body = await response.clone().text();
          if (
            body.includes("Server function info not found") &&
            sessionStorage.getItem(reloadKey) !== "1"
          ) {
            sessionStorage.setItem(reloadKey, "1");
            recarregarComProtecao();
          }
        }
      } catch {
        // A resposta original sempre continua sendo devolvida.
      }
      return response;
    }) as typeof window.fetch;

    const clearGuard = window.setTimeout(() => sessionStorage.removeItem(reloadKey), 15_000);
    return () => {
      window.fetch = originalFetch;
      window.clearTimeout(clearGuard);
    };
  }, []);

  // Abas abertas durante um deploy podem manter IDs antigos das server functions.
  // Se isso acontecer, recarrega uma única vez para alinhar cliente e servidor.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      recoverFromStaleServerFunction(event.reason);
    };
    const onWindowError = (event: ErrorEvent) => {
      recoverFromStaleServerFunction(event.error ?? event.message);
    };

    window.addEventListener("unhandledrejection", onUnhandledRejection);
    window.addEventListener("error", onWindowError);

    return () => {
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
      window.removeEventListener("error", onWindowError);
    };
  }, []);

  // Registra o service worker (PWA) — permite instalar o painel como app.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        // Força checar por uma versão nova do SW a cada carga (evita cache antigo).
        reg.update().catch(() => {});
      })
      .catch((err) => {
        console.warn("Falha ao registrar service worker:", err);
      });
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AnalyticsObserver pathname={pathname} />
      <CartProvider>
        <div className={`flex flex-col bg-gradient-to-b from-primary/5 via-background to-background ${pathname.replace(/\/$/, "") === "/admin/agente" ? "h-dvh overflow-hidden" : "min-h-screen"}`}>
          {/* Decoração de fundo - gradiente nas laterais */}
          <div className="fixed inset-0 -z-10 pointer-events-none overflow-hidden">
            <div className="absolute -top-40 -left-40 w-96 h-96 rounded-full bg-primary/10 blur-3xl" />
            <div className="absolute -top-40 -right-40 w-96 h-96 rounded-full bg-accent/10 blur-3xl" />
            <div className="absolute -bottom-40 -left-40 w-96 h-96 rounded-full bg-teal/5 blur-3xl" />
            <div className="absolute -bottom-40 -right-40 w-96 h-96 rounded-full bg-primary/5 blur-3xl" />
          </div>

          {isAdminPath ? !isLoginPage && <AdminHeader /> : isKitchenPath || isAccessPath ? null : <SiteHeader />}

          <main className={`flex-1 relative z-10 ${pathname.replace(/\/$/, "") === "/admin/agente" ? "min-h-0 overflow-hidden" : ""}`}>
            <Outlet />
          </main>

          {mounted && !isAdminPath && !isKitchenPath && !isAccessPath && <SiteFooter />}
        </div>
        <Toaster position="top-right" closeButton={false} offset={20} />
        {mounted && !isAdminPath && !isKitchenPath && !isAccessPath && !hideFloatingPurchaseWidget && (
          <CartSheet>
            {!bfActive && <FloatingDiscountWidget />}
          </CartSheet>
        )}
      </CartProvider>
    </QueryClientProvider>
  );
}
