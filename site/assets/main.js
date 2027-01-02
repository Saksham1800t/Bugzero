// Scroll effects. Every page reads the same without this file.
(() => {
  const header = document.querySelector("header.site");
  const progress = document.querySelector(".progress");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Elements with data-speed move at their own pace, which gives the parallax depth.
  const layers = still ? [] : [...document.querySelectorAll("[data-speed]")];
  const scene = document.querySelector(".scene");
  const pointer = { x: 0, y: 0 };

  const story = document.querySelector(".story");
  const steps = story ? [...story.querySelectorAll(".steps li")] : [];
  const frames = story ? [...story.querySelectorAll(".frames pre")] : [];
  if (story) story.classList.add("live");

  let queued = false;
  const draw = () => {
    queued = false;
    const y = window.scrollY;
    const height = window.innerHeight;
    header.classList.toggle("scrolled", y > 12);

    const room = document.documentElement.scrollHeight - height;
    progress.style.transform = `scaleX(${room > 0 ? Math.min(y / room, 1) : 0})`;

    for (const layer of layers) {
      const speed = Number(layer.dataset.speed);
      const depth = Number(layer.dataset.depth || 0);
      // Layers inside the page move relative to where they sit; the fixed backdrop moves with the scroll.
      const from = layer.closest(".backdrop") ? y : height / 2 - layer.parentElement.getBoundingClientRect().top;
      layer.style.transform = `translate3d(${pointer.x * depth}px, ${from * speed + pointer.y * depth}px, 0)`;
    }

    // The step nearest the middle of the screen drives the picture beside it.
    if (steps.length) {
      const middle = height * 0.6;
      let current = 0;
      steps.forEach((step, index) => {
        if (step.getBoundingClientRect().top < middle) current = index;
      });
      steps.forEach((step, index) => step.classList.toggle("active", index === current));
      frames.forEach((frame, index) => frame.classList.toggle("active", index === current));
    }
  };
  const schedule = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(draw);
    }
  };
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);

  if (scene && !still) {
    scene.addEventListener("pointermove", (event) => {
      const box = scene.getBoundingClientRect();
      pointer.x = (event.clientX - box.left) / box.width - 0.5;
      pointer.y = (event.clientY - box.top) / box.height - 0.5;
      schedule();
    });
    scene.addEventListener("pointerleave", () => {
      pointer.x = 0;
      pointer.y = 0;
      schedule();
    });
  }

  // Slide sections in as they arrive. Only what is still below the screen is hidden first.
  if (!still && "IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove("pending");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px" }
    );
    for (const element of document.querySelectorAll(".reveal")) {
      if (element.getBoundingClientRect().top > window.innerHeight) {
        element.classList.add("pending");
        observer.observe(element);
      }
    }
  }

  draw();
})();
