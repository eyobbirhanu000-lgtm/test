import { Request,Response } from "express"
import { users ,oauthAccounts} from "../db/schema";
import { db } from "../db";
import { and, eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { randomUUID } from "crypto";
import { verifyGoogleToken } from "../services/googleAuth.service"; 

const generateToken=(userId:string)=>{
    const secret = process.env.JWT_SECRET;

    if (!secret) {
        throw new Error("JWT_SECRET is not configured");
    }

    return jwt.sign({userId},secret,{expiresIn:"15d"})
}

export const register=async (req:Request,res:Response)=>{
    try {

        const {email,username,password}=req.body;
        console.log("register controller called",email,username,password);

        if(!email || !username || !password){
            return res.status(400).json({
                message:"All fields are required"
            })
        }

        if(password.length<6){
            return res.status(400).json({
                message:"Password must be at least 6 characters"
            })
        }

        const existingUserEmail = await db.select().from(users).where(eq(users.email,email)).execute();

        if(existingUserEmail.length>0){
            return res.status(400).json({
                message:"User already exists with this email"
            })
        }

        const existingUserUsername = await db.select().from(users).where(eq(users.username,username)).execute();

        if(existingUserUsername.length>0){
            return res.status(400).json({
                message:"User already exists with this username"
            })
        }
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        const newUser = await db.insert(users).values({
            email,
            username,
            password: hashedPassword
        }).returning().execute();

        const token = generateToken(newUser[0].id);

        res.status(201).json({
            message:"User registered successfully",
            user:{
                id:newUser[0].id,
                email:newUser[0].email,
                username:newUser[0].username,
                createdAt:newUser[0].createdAt,
                updatedAt:newUser[0].updatedAt
            },
            token
        })
        
    } catch (error) {
        console.log("error on register controller",error);
        res.status(500).json({
            message:"Internal server error"
        })
    }
}


export const login=async (req:Request,res:Response)=>{
    try {
        const {email,password}=req.body;

        if(!email || !password){
            return res.status(400).json({
                message:"All fields are required"
            })
        }

        const user = await db.select().from(users).where(eq(users.email,email)).execute();

        if(user.length===0){
            return res.status(400).json({
                message:"User does not exist with this email"
            })
        }


        if (!user[0].password) {
            return res.status(400).json({
                message: "Invalid credentials",
            });
        }
        const isMatch = await bcrypt.compare(password, user[0].password);

        if(!isMatch){
            return res.status(400).json({
                message:"Invalid credentials"
            })
        }

        const token = generateToken(user[0].id);

        res.status(200).json({
            message:"User logged in successfully",
            user:{
                id:user[0].id,
                email:user[0].email,
                username:user[0].username,
                createdAt:user[0].createdAt,
                updatedAt:user[0].updatedAt
            },
            token
        })

    } catch (error) {
        console.log("error on login controller",error);
        res.status(500).json({
            message:"Internal server error"
        })
    }
}


export const getMe = async (req: Request, res: Response) => {
   try{

       return res.status(200).json({
         user: req.user,
       });
   }catch(error){
        console.log("error in get me controller");
        res.status(500).json({message:"Internal server error"})
   }
};





// Helper: find an existing user through Google identity
const findGoogleUser = async (googleId: string) => {
  const [account] = await db
    .select()
    .from(oauthAccounts)
    .where(
      and(
        eq(oauthAccounts.provider, "GOOGLE"),
        eq(oauthAccounts.providerAccountId, googleId)
      )
    )
    .limit(1);

  if (!account) return null;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, account.userId))
    .limit(1);

  return user ?? null;
};



export const googleLogin = async (
  req: Request,
  res: Response
) => {
  try {
    const { idToken } = req.body;

    // 1. Validate Google ID token
    if (!idToken || typeof idToken !== "string") {
      return res.status(400).json({
        message: "Google ID token is required",
      });
    }

    // 2. Verify Google identity
    const googleUser = await verifyGoogleToken(idToken);

    // 3. Find existing Google account
    let user = await findGoogleUser(googleUser.googleId);

    if (!user) {
      // 4. Check whether email already exists
      const [existingEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, googleUser.email))
        .limit(1);

      if (existingEmail) {
        return res.status(409).json({
          message:
            "An account already exists with this email. Please log in using your existing method.",
          code: "GOOGLE_ACCOUNT_LINK_REQUIRED",
        });
      }

      // 5. Get actual Google profile name
      const username =
        googleUser.name?.trim() ||
        googleUser.email.split("@")[0];

      try {
        // 6. Create user and Google OAuth account atomically
        user = await db.transaction(async (tx) => {
          const [newUser] = await tx
            .insert(users)
            .values({
              email: googleUser.email,
              username,
              password: null,
            })
            .returning();

          await tx.insert(oauthAccounts).values({
            userId: newUser.id,
            provider: "GOOGLE",
            providerAccountId: googleUser.googleId,
          });

          return newUser;
        });
      } catch (error: any) {
        // 7. Handle concurrent requests and duplicate identities
        if (error?.code === "23505") {
          user = await findGoogleUser(googleUser.googleId);

          if (!user) {
            const [emailUser] = await db
              .select()
              .from(users)
              .where(eq(users.email, googleUser.email))
              .limit(1);

            if (emailUser) {
              return res.status(409).json({
                message:
                  "An account already exists with this email.",
                code: "GOOGLE_ACCOUNT_LINK_REQUIRED",
              });
            }
          }

          if (!user) {
            throw error;
          }
        } else {
          throw error;
        }
      }
    }

    // 8. Ensure user exists
    if (!user) {
      throw new Error("Unable to resolve Google user");
    }

    // 9. Generate JWT
    const token = generateToken(user.id);

    // 10. Return authenticated user
    return res.status(200).json({
      message: "Google login successful",
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  } catch (error) {
    console.error("Google login error:", error);

    return res.status(500).json({
      message: "Unable to authenticate with Google",
    });
  }
};




export const linkGoogleAccount = async (
  req: Request,
  res: Response
) => {
  try {


   if (!req.user) {
        return res.status(401).json({
            message: "Authentication required",
        });
    } 
    const { idToken } = req.body;

    if (!idToken || typeof idToken !== "string") {
      return res.status(400).json({
        message: "Google ID token is required",
      });
    }

    const googleUser = await verifyGoogleToken(idToken);

    // req.user comes from your existing protectRoute middleware
    const currentUser = req.user;

    if (!currentUser) {
      return res.status(401).json({
        message: "Authentication required",
      });
    }

    // Require the Google email to match the
    // authenticated user's verified email.
    if (
      googleUser.email !== currentUser.email.toLowerCase()
    ) {
      return res.status(403).json({
        message: "Google email does not match your account",
      });
    }

    const [existingAccount] = await db
      .select()
      .from(oauthAccounts)
      .where(
        and(
            eq(oauthAccounts.provider, "GOOGLE"),
            eq(oauthAccounts.providerAccountId, googleUser.googleId)
        )
      )
      .limit(1);

    if (existingAccount) {
      return res.status(409).json({
        message: "This Google account is already connected",
      });
    }

    await db.insert(oauthAccounts).values({
      userId: currentUser.id,
      provider: "GOOGLE",
      providerAccountId: googleUser.googleId,
    });

    return res.status(200).json({
      message: "Google account connected successfully",
    });

  } catch (error) {
    console.error("Google linking error:", error);

    return res.status(500).json({
      message: "Unable to connect Google account",
    });
  }
};

