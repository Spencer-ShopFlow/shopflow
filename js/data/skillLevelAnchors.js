// ============================================
// SKILL LEVEL ANCHORS — item i410: what each level looks like, for the printed progress report
// The program-wide Beginning / Developing / Proficient / Advanced descriptions of the 46 skills in the
// approved Skills List Draft 3 (approved Sept 22, 2026), copied by script from
// ShopFlow_Skill_Level_Anchors_Draft3_v1.json (19,708 bytes, SHA-256
// 7e47681bb017324da6de424b478a98bafd4dbab601117cfbd6d799656906c0c1). Do not reword: the text is hers.
// Keyed by the stored skill name (ShopFlow_Skill_Library_Stored_Names_v2). find() matches a skill by
// its stored name, capitals ignored, everything else exact; never by id (ids change at the cutover).
// READ-ONLY data: nothing here touches the database.
// The contracts' own levelDescriptors (activities[].skillsAssessed[].levels) are teacher-only and are
// not used here.
// ============================================

const skillLevelAnchors = {
    SOURCE: 'ShopFlow_Skill_Level_Anchors_Draft3_v1.json',
    LEVELS: ['Beginning', 'Developing', 'Proficient', 'Advanced'],
    SKILLS: {
        "Problem Definition & Research": {
            beginning: "Restates the problem only with help; research is missing or copied.",
            developing: "Names the goal and some constraints; research is thin or loosely connected.",
            proficient: "Defines the goal, user needs, measurable criteria, and constraints, backed by credible research.",
            advanced: "Reframes the problem from research or user evidence and uncovers needs the client didn't state."
        },
        "Concept Generation & Selection": {
            beginning: "Offers one idea or copies another's.",
            developing: "Offers several ideas, but they are variations of one concept; selection is by preference.",
            proficient: "Generates distinct concepts and selects one with a decision matrix tied to the criteria.",
            advanced: "Generates novel concepts from research and prior work and defends trade-offs in the selection."
        },
        "Prototyping, Testing & Iteration": {
            beginning: "Builds without a plan and does not test or revise.",
            developing: "Builds and tests once; changes are not tied to data.",
            proficient: "Builds a fit-for-purpose prototype, tests against criteria, and revises using the data.",
            advanced: "Plans several rounds of prototypes at rising fidelity, isolates variables, and anticipates failures."
        },
        "Design Analysis: Failure Modes & Life Cycle": {
            beginning: "Does not consider how a design could fail or what happens at end of life.",
            developing: "Names obvious flaws or life-cycle issues when prompted.",
            proficient: "Uses a DFMEA-style review and life-cycle thinking to find and fix flaws and reduce environmental impact.",
            advanced: "Weighs failure risk, sustainability, and cost together and changes the design before problems appear."
        },
        "Design Documentation": {
            beginning: "Documentation is missing or unreadable.",
            developing: "Documents some steps; gaps make the process hard to follow.",
            proficient: "Documents ideas, decisions, and data so an outsider can follow the process.",
            advanced: "Produces professional-grade documentation that others could use to continue the work."
        },
        "Technical Sketching & Visualization": {
            beginning: "Sketches are unrecognizable or lack proportion.",
            developing: "Sketches are recognizable but have proportion or annotation errors.",
            proficient: "Produces clear, proportional, annotated sketches that communicate a design without explanation.",
            advanced: "Sketches complex, unfamiliar objects quickly and uses sketches to lead team discussion."
        },
        "3D Solid Modeling (CAD)": {
            beginning: "Cannot create a model without step-by-step help.",
            developing: "Creates simple models with errors in geometry, constraints, or feature order.",
            proficient: "Creates accurate, fully constrained parametric models that match design intent and suit the manufacturing process.",
            advanced: "Chooses efficient modeling strategies for unfamiliar parts and builds models that update cleanly when changed."
        },
        "CAD Assemblies & Motion": {
            beginning: "Cannot assemble parts or apply joints.",
            developing: "Positions parts but joints are missing or wrong.",
            proficient: "Builds assemblies with correct joints, subassemblies, and library parts, and verifies motion.",
            advanced: "Builds complex assemblies, finds interferences through simulation, and fixes them."
        },
        "Technical Drawings & Views": {
            beginning: "Cannot produce views from a model.",
            developing: "Produces views with alignment, line-type, or missing-element errors.",
            proficient: "Produces complete drawings with correct views, sections, and title block that someone else could manufacture from.",
            advanced: "Chooses the best combination of views, sections, and details for complex parts and assemblies."
        },
        "Dimensioning & Tolerancing": {
            beginning: "Dimensions are missing, duplicated, or unreadable.",
            developing: "Dimensions most features but breaks conventions or ignores tolerances.",
            proficient: "Fully dimensions parts to convention and applies and interprets tolerances correctly.",
            advanced: "Selects tolerances from function and manufacturing capability and accounts for stack-up."
        },
        "Reverse Engineering": {
            beginning: "Describes a product only by appearance.",
            developing: "Identifies parts and materials but not how or why they work together.",
            proficient: "Analyzes and documents a product's function, structure, and materials and produces drawings from it.",
            advanced: "Explains the design and manufacturing trade-offs behind a product and proposes grounded improvements."
        },
        "Blueprint Reading": {
            beginning: "Cannot extract basic information from a print.",
            developing: "Reads some symbols and dimensions but misreads line types, scales, or notes.",
            proficient: "Reads symbols, line types, scales, notes, and multiview drawings accurately and builds from a print.",
            advanced: "Interprets unfamiliar or complex prints and catches errors in them."
        },
        "Schematic Reading": {
            beginning: "Cannot identify components on a schematic.",
            developing: "Identifies some symbols but cannot trace the system's flow.",
            proficient: "Identifies components, traces flow, finds errors, and builds from a schematic.",
            advanced: "Works across schematic standards and uses schematics to diagnose unfamiliar systems."
        },
        "Material Selection & Properties": {
            beginning: "Chooses materials by familiarity or appearance.",
            developing: "Justifies a choice with one property.",
            proficient: "Selects materials against several criteria (properties, cost, availability, manufacturability) and tests properties.",
            advanced: "Weighs competing properties and life-cycle factors using reference data for unfamiliar applications."
        },
        "Forces, Stress & Simulation": {
            beginning: "Cannot identify the forces acting on a part.",
            developing: "Identifies forces but cannot judge their type or size.",
            proficient: "Identifies the types and magnitude of stresses and checks a design's strength with simulation.",
            advanced: "Uses analysis and simulation results to optimize a design and recognizes the limits of the simulation."
        },
        "Manufacturing Processes": {
            beginning: "Cannot name how products are made.",
            developing: "Names processes but cannot match them to products.",
            proficient: "Explains how common processes work and matches processes to materials, geometry, and volume.",
            advanced: "Evaluates process options for unfamiliar products, including cost trade-offs at different volumes."
        },
        "Production Planning & Scheduling": {
            beginning: "Has no production or project plan.",
            developing: "Lists steps without timing, dependencies, or constraints.",
            proficient: "Uses flowcharts, DFM, and CPM/PERT scheduling to plan production and a project timeline.",
            advanced: "Manages a multi-week plan, adjusts it as conditions change, and designs packaging for shipping."
        },
        "Additive Manufacturing (3D Printing)": {
            beginning: "Cannot prepare a model to print.",
            developing: "Prints with default settings; misses supports or orientation.",
            proficient: "Selects material, process, and settings and prepares, configures, and runs prints that meet specifications.",
            advanced: "Optimizes settings for function, diagnoses failures, and uses printing strategically in a design."
        },
        "Subtractive Manufacturing (CNC Milling)": {
            beginning: "Cannot describe the machining process.",
            developing: "Describes steps and runs the mill only with close supervision.",
            proficient: "Selects material, tooling, and method and safely produces a part on the CNC mill that meets the drawing.",
            advanced: "Plans efficient CAM toolpaths and adjusts for problems during machining."
        },
        "Precision Measurement": {
            beginning: "Uses measuring tools incorrectly.",
            developing: "Reads tools with frequent errors; forgets to zero or convert.",
            proficient: "Selects the right instrument, measures accurately and consistently, and converts between systems.",
            advanced: "Accounts for environmental effects and measurement error on unfamiliar parts."
        },
        "Units & Technical Math": {
            beginning: "Makes frequent unit and arithmetic errors.",
            developing: "Converts simple units; struggles with scientific notation, significant figures, or charts.",
            proficient: "Performs technical calculations with correct units, conversions, and significant figures and reads charts accurately.",
            advanced: "Chooses and applies the right math for unfamiliar engineering problems and checks results for reasonableness."
        },
        "Physics of Engineering": {
            beginning: "Confuses mass and weight; cannot state Newton's laws.",
            developing: "States the laws but cannot apply them.",
            proficient: "Applies Newton's laws and the mass–weight distinction to explain how a design behaves.",
            advanced: "Uses physics to predict and improve the performance of an unfamiliar design."
        },
        "Electrical Theory & Circuits": {
            beginning: "Cannot build a working circuit or define voltage, current, and resistance.",
            developing: "Builds simple circuits from a diagram; calculations have errors.",
            proficient: "Applies Ohm's, Kirchhoff's, and Watt's laws and builds and troubleshoots series and parallel circuits.",
            advanced: "Designs circuits for an application and diagnoses faults in unfamiliar circuits."
        },
        "Wiring, Connections & Power": {
            beginning: "Makes unreliable or unsafe connections.",
            developing: "Makes basic connections but chooses methods poorly or skips testing.",
            proficient: "Selects, makes, and tests reliable connections, wiring, and power supplies following schematics and ESD practice.",
            advanced: "Builds and troubleshoots complete wiring systems for an unfamiliar application."
        },
        "Motors & Mechanical Drives": {
            beginning: "Cannot identify motor types or drive components.",
            developing: "Identifies components but cannot read specifications or calculate loads.",
            proficient: "Reads motor nameplates, calculates loads, and selects gears, belts, chains, and couplings for a use.",
            advanced: "Matches motors and drives to the requirements of an unfamiliar mechanism."
        },
        "Fluid Power: Hydraulics, Pneumatics & Pumps": {
            beginning: "Cannot explain pressure, flow, or force in a fluid system.",
            developing: "Names components but cannot explain how the system works.",
            proficient: "Explains fluid power principles and fluid properties and reads fluid power and pumping schematics.",
            advanced: "Applies fluid power principles to analyze or propose an unfamiliar system."
        },
        "Robot Systems & Applications": {
            beginning: "Cannot name a robot's components.",
            developing: "Names components but cannot match robots to applications.",
            proficient: "Explains components, sensors, payload, and work envelope and judges whether a robot suits an application.",
            advanced: "Evaluates robot options for an unfamiliar application and justifies the choice."
        },
        "Robot Programming & Operation": {
            beginning: "Cannot make the robot move to a position.",
            developing: "Runs and edits simple programs with help; coordinates and home position are shaky.",
            proficient: "Programs, touches up, and runs robot tasks using coordinates, home position, inputs and outputs, and cycle-time estimates.",
            advanced: "Programs efficient, reliable routines for unfamiliar tasks and integrates sensors."
        },
        "Robot Troubleshooting": {
            beginning: "Cannot tell why a robot task failed.",
            developing: "Notices symptoms but cannot trace the cause.",
            proficient: "Uses alarms, positional data, and systematic checks to find and fix robot faults.",
            advanced: "Diagnoses unfamiliar faults and changes the program or setup to prevent them."
        },
        "End-of-Arm Tooling": {
            beginning: "Cannot name gripper or tooling types.",
            developing: "Names tooling but chooses poorly for the job.",
            proficient: "Selects, sets up, and evaluates end-of-arm tooling for a task's material and requirements.",
            advanced: "Designs custom tooling in CAD and evaluates it against the task."
        },
        "Automation & PLC Fundamentals": {
            beginning: "Cannot describe what a PLC does.",
            developing: "Describes PLCs in general terms.",
            proficient: "Explains a PLC's role in an automated system and identifies its hardware components.",
            advanced: "Explains how a PLC coordinates robots, sensors, and machines in an unfamiliar system."
        },
        "Shop & Electrical Safety": {
            beginning: "Ignores safety equipment or procedures.",
            developing: "Follows safety rules when reminded.",
            proficient: "Selects and uses PPE, safety equipment, and lockout/tagout, and operates tools safely without reminders.",
            advanced: "Spots hazards before they cause harm and helps others work safely."
        },
        "Systems Thinking": {
            beginning: "Treats each part of a design in isolation.",
            developing: "Notices that parts interact but misses how a change affects the whole system.",
            proficient: "Maps a system's inputs, outputs, and subsystem interactions and predicts how a change in one part affects the rest.",
            advanced: "Designs and troubleshoots whole systems, anticipating unintended effects across subsystems."
        },
        "CNC Programming & CAM": {
            beginning: "Cannot create a toolpath.",
            developing: "Creates basic toolpaths with help; tool or depth choices are unsafe.",
            proficient: "Creates complete CAM setups, simulates them, and posts working G-code.",
            advanced: "Optimizes toolpaths for time, finish, and tool life on unfamiliar parts."
        },
        "Drone Operation & Airspace": {
            beginning: "Cannot state basic drone safety or airspace rules.",
            developing: "Knows the rules but applies them inconsistently.",
            proficient: "Plans and flies missions within FAA rules and explains airspace, weather, and preflight requirements.",
            advanced: "Plans complex missions, such as mapping or inspection, and is ready for the Part 107 exam."
        },
        "Teamwork & Collaboration": {
            beginning: "Does not contribute, or dominates without regard for the team.",
            developing: "Contributes unevenly; needs help to resolve conflicts.",
            proficient: "Contributes consistently, gives and receives feedback, respects differences, and resolves minor conflicts.",
            advanced: "Raises the whole team's performance and draws in quieter teammates."
        },
        "Punctuality & Time Management": {
            beginning: "Often late or off-task; misses deadlines.",
            developing: "On time but slow to start; misses some deadlines.",
            proficient: "Starts promptly, uses time well, meets deadlines, and communicates before problems arise.",
            advanced: "Plans across days and helps teammates stay on schedule."
        },
        "Personal Responsibility & Accountability": {
            beginning: "Blames others and does not follow through.",
            developing: "Follows through partly; admits mistakes only when confronted.",
            proficient: "Keeps commitments, owns mistakes, acts honestly, and fixes problems.",
            advanced: "Takes responsibility for team success and models integrity for peers."
        },
        "Written Communication": {
            beginning: "Writing does not address the prompt.",
            developing: "Addresses the prompt without evidence or explanation.",
            proficient: "Writes complete, evidence-based responses and technical text an outsider can follow.",
            advanced: "Writes clearly for unfamiliar audiences, connecting evidence to engineering principles."
        },
        "Following Classroom Norms & Expectations": {
            beginning: "Needs repeated redirection on norms and safety.",
            developing: "Follows norms inconsistently, mainly when supervised.",
            proficient: "Follows norms, safety protocols, and professional conduct without reminders.",
            advanced: "Models norms and respectfully helps peers meet them."
        },
        "Project Management": {
            beginning: "The team has no shared plan; work is assigned as it comes up.",
            developing: "The team lists tasks but doesn't track progress or adjust.",
            proficient: "Breaks the project into tasks with owners and deadlines, tracks progress, and adjusts the plan when it slips.",
            advanced: "Manages a multi-week project with dependencies and risks and keeps the team on schedule without teacher prompting."
        },
        "Presentation & Oral Communication": {
            beginning: "Presentation has no clear message; reads notes.",
            developing: "Covers key points but is disorganized or text-heavy.",
            proficient: "Presents clearly and logically with supporting visuals and answers questions accurately.",
            advanced: "Engages unfamiliar or professional audiences and handles tough questions with evidence."
        },
        "Career Readiness & Planning": {
            beginning: "Cannot describe careers or a personal plan.",
            developing: "Names careers but has no plan.",
            proficient: "Researches careers and requirements, keeps a career plan, and prepares résumé, portfolio, and interview materials.",
            advanced: "Networks with professionals and pursues a specific, researched postsecondary plan."
        },
        "Professional Ethics & Law": {
            beginning: "Does not recognize ethical or legal issues.",
            developing: "Recognizes issues only in clear-cut cases.",
            proficient: "Identifies regulations, labor law, intellectual property, and conflicts of interest and reasons through them.",
            advanced: "Raises ethical and legal issues in their own work before being asked."
        },
        "Critical Thinking & Resilience": {
            beginning: "Gives up or stalls when work gets hard.",
            developing: "Persists with prompting; decisions lack reasoning.",
            proficient: "Applies critical thinking to workplace problems and manages stress and setbacks constructively.",
            advanced: "Stays effective under pressure and helps the team work through setbacks."
        },
        "Digital Workplace Skills": {
            beginning: "Struggles with basic software and file management.",
            developing: "Uses tools with help; files are disorganized.",
            proficient: "Selects and uses software, keeps organized and secure records, and communicates professionally online.",
            advanced: "Sets up digital systems that help the whole team work efficiently."
        }
    },
    _byName: null,

    // The four descriptions for a skill name ({ beginning, developing, proficient, advanced }), or null.
    find: function(name) {
        if (typeof name !== 'string' || !name) return null;
        if (!this._byName) {
            this._byName = new Map();
            for (const [k, v] of Object.entries(this.SKILLS)) this._byName.set(k.toLowerCase(), v);
        }
        return this._byName.get(name.toLowerCase()) || null;
    },

    // The description of one level ('Beginning'… 'Advanced', any capitals) for a skill name; '' when none.
    describe: function(name, level) {
        const s = this.find(name);
        const text = s ? s[String(level || '').toLowerCase()] : '';
        return typeof text === 'string' ? text : '';
    }
};
