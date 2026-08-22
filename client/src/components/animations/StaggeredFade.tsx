import { motion, useInView } from "framer-motion";
import { useRef } from "react";
import { cn } from "@/lib/utils";

type StaggeredFadeProps = {
  text: string;
  className?: string;
  as?: "h1" | "h2" | "h3";
};

export const StaggeredFade: React.FC<StaggeredFadeProps> = ({
  text,
  className = "",
  as = "h2",
}) => {
  const containerVariants = {
    hidden: {},
    show: {
      transition: {
        staggerChildren: 0.04,
      },
    },
  };

  const wordVariants = {
    hidden: { opacity: 0, y: 8 },
    show: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.3, ease: [0, 0, 0.2, 1] as const },
    },
  };

  const words = text.split(" ");
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true });

  const MotionTag = motion[as] as typeof motion.h1;

  return (
    <MotionTag
      ref={ref}
      initial="hidden"
      animate={isInView ? "show" : "hidden"}
      variants={containerVariants}
      className={cn(
        "flex flex-wrap gap-x-[0.3em]",
        className
      )}
    >
      {words.map((word, i) => (
        <motion.span key={`${word}-${i}`} variants={wordVariants} className="inline-block">
          {word}
        </motion.span>
      ))}
    </MotionTag>
  );
};
