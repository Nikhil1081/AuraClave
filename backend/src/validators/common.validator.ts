import { z } from "zod";
import { Types } from "mongoose";

export const objectId = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), { message: "Not a valid id." });

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

export const email = z.string().trim().toLowerCase().email("Please provide a valid email address.");

/** 8+ chars with some variety. Length matters more than symbol soup. */
export const password = z
  .string()
  .min(8, "Passwords must be at least 8 characters.")
  .max(200, "That password is too long.")
  .refine((value) => /[a-zA-Z]/.test(value) && /[0-9]/.test(value), {
    message: "Include at least one letter and one number."
  });

export const shortText = (max: number) => z.string().trim().max(max);
export const requiredText = (max: number, label = "This field") =>
  z.string().trim().min(1, `${label} is required.`).max(max);

export const idParam = (key: string) => z.object({ [key]: objectId }).passthrough();

export const timezone = z
  .string()
  .trim()
  .max(64)
  .refine(
    (value) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    },
    { message: "Unknown time zone." }
  );

export const isoDate = z.coerce.date();
