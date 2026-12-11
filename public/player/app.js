/* MEJV Player landing — small, dependency-free enhancements. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------------------------------------------------------------- nav */
  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("is-stuck", window.scrollY > 8);
  onScroll();
  addEventListener("scroll", onScroll, { passive: true });

  /* ------------------------------------------------------------- reveal */
  const reveal = $$(".reveal");
  if ("IntersectionObserver" in window && !reduced.matches) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 }
    );
    reveal.forEach((el) => io.observe(el));
  } else {
    reveal.forEach((el) => el.classList.add("is-visible"));
  }

  /* ------------------------------------------------------- card spotlight */
  if (window.matchMedia("(pointer: fine)").matches) {
    $$(".card").forEach((card) => {
      card.addEventListener("pointermove", (event) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      });
    });
  }

  /* ---------------------------------------------------------------- toast */
  const toast = $("#toast");
  let toastTimer;
  const say = (message) => {
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add("is-on"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove("is-on");
      setTimeout(() => { toast.hidden = true; }, 250);
    }, 2400);
  };

  /* -------------------------------------------------------------- copy SHA */
  const shaEl = $("#sha");
  const copyBtn = $("#copy");
  if (shaEl && copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const value = shaEl.textContent.trim();
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        const area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.cssText = "position:fixed;top:-1000px;opacity:0";
        document.body.appendChild(area);
        area.select();
        try { document.execCommand("copy"); } catch { /* no clipboard access */ }
        area.remove();
      }
      copyBtn.classList.add("is-done");
      setTimeout(() => copyBtn.classList.remove("is-done"), 1600);
      say("SHA-256 copiado");
    });
  }

  /* ---------------------------------------------------------------- share */
  const shareBtn = $("#share");
  if (shareBtn) {
    shareBtn.addEventListener("click", async () => {
      const data = {
        title: "MEJV Player",
        text: "MEJV Player: YouTube Music gratis, sin anuncios y con temas. Para Android y TV.",
        url: location.href,
      };
      if (navigator.share) {
        try { await navigator.share(data); return; } catch (error) {
          if (error && error.name === "AbortError") return;
        }
      }
      try {
        await navigator.clipboard.writeText(location.href);
        say("Enlace copiado");
      } catch {
        say("Copia el enlace de la barra de direcciones");
      }
    });
  }

  /* ---------------------------------------------------------------- clock */
  const clock = $("#clock");
  if (clock) {
    const tick = () => {
      clock.textContent = new Date().toLocaleTimeString("es-ES", {
        hour: "2-digit", minute: "2-digit", hour12: false,
      });
    };
    tick();
    setInterval(tick, 30_000);
  }
})();
