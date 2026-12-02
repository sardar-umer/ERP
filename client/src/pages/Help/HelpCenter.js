import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Box,
  Paper,
  Typography,
  TextField,
  InputAdornment,
  Grid,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  Stack,
  Button,
  Breadcrumbs,
  Divider,
  Alert,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  ToggleButton,
  ToggleButtonGroup
} from '@mui/material';
import {
  Search as SearchIcon,
  HelpOutline as HelpIcon,
  ArrowBack as ArrowBackIcon,
  ArrowForward as ArrowForwardIcon,
  OpenInNew as OpenIcon,
  CheckCircleOutline as CheckIcon,
  ErrorOutline as ErrorIcon,
  LightbulbOutlined as TipIcon,
  ChevronRight as ChevronRightIcon,
  ChevronLeft as ChevronLeftIcon,
  ArrowDownward as ArrowDownIcon,
  Translate as TranslateIcon
} from '@mui/icons-material';
import { useAuth } from '../../contexts/AuthContext';
import { isRouteAccessible } from '../../utils/permissions';
import { HELP_GUIDES, HELP_MODULES, findHelpGuide } from '../../data/helpGuides';
import { HELP_UI, localizeGuide, moduleLabel } from '../../data/helpGuidesUr';

const LANG_KEY = 'sgc:help-lang';
const URDU_FONT = '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", "Noto Naskh Arabic", serif';
const URDU_FONT_HREF = 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&display=swap';

const readLang = () => {
  try {
    return localStorage.getItem(LANG_KEY) === 'ur' ? 'ur' : 'en';
  } catch {
    return 'en';
  }
};

// Load the Urdu web font once, only when Urdu is first shown
const ensureUrduFont = () => {
  if (document.getElementById('help-urdu-font')) return;
  const link = document.createElement('link');
  link.id = 'help-urdu-font';
  link.rel = 'stylesheet';
  link.href = URDU_FONT_HREF;
  document.head.appendChild(link);
};

const matchesQuery = (guide, q, lang) => {
  if (!q) return true;
  const g = localizeGuide(guide, lang);
  // English title + keywords always count, so "indent" finds the Urdu guide too
  const hay = [guide.title, guide.summary, guide.module, g.title, g.summary, moduleLabel(guide.module, lang), ...(guide.keywords || [])]
    .join(' ')
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
};

const MenuPath = ({ parts, rtl }) => (
  <Breadcrumbs
    separator={rtl ? <ChevronLeftIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
    sx={{ '& ol': { flexWrap: 'wrap' } }}
  >
    {parts.map((p) => (
      // Menu names are the real (English) screen labels — keep them left-to-right
      <Typography key={p} variant="body2" fontWeight={600} color="text.primary" dir="ltr" sx={{ fontFamily: 'inherit' }}>
        {p}
      </Typography>
    ))}
  </Breadcrumbs>
);

const SectionTitle = ({ children }) => (
  <Typography variant="h6" fontWeight={700} sx={{ mt: 4, mb: 1.5, fontFamily: 'inherit' }}>
    {children}
  </Typography>
);

/* ─── One guide ─────────────────────────────────────────────────────────── */
const GuideView = ({ guide, canOpenForm, t, lang }) => {
  const navigate = useNavigate();
  const rtl = lang === 'ur';
  return (
    <Box>
      <Button
        startIcon={rtl ? <ArrowForwardIcon /> : <ArrowBackIcon />}
        onClick={() => navigate('/help')}
        sx={{ mb: 2, fontFamily: 'inherit' }}
      >
        {t.allGuides}
      </Button>

      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3 }}>
        <Chip label={moduleLabel(guide.module, lang)} size="small" color="primary" variant="outlined" sx={{ mb: 1, fontFamily: 'inherit' }} />
        <Typography variant="h5" fontWeight={800} sx={{ fontFamily: 'inherit' }}>
          {t.howToCreate} {guide.title}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mt: 1, fontFamily: 'inherit' }}>
          {guide.summary}
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mt: 2.5 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'inherit' }}>
              {t.whereInMenu}
            </Typography>
            <MenuPath parts={guide.menuPath} rtl={rtl} />
          </Box>
          {guide.formPath && canOpenForm && (
            <Button
              variant="contained"
              endIcon={<OpenIcon />}
              onClick={() => navigate(guide.formPath)}
              sx={{ flexShrink: 0, fontFamily: 'inherit' }}
            >
              {t.openForm}
            </Button>
          )}
        </Stack>
        {guide.formPath && !canOpenForm && (
          <Alert severity="info" sx={{ mt: 2, fontFamily: 'inherit' }}>
            {t.noAccess}
          </Alert>
        )}

        {guide.beforeYouStart?.length > 0 && (
          <>
            <SectionTitle>{t.haveReady}</SectionTitle>
            <List dense disablePadding>
              {guide.beforeYouStart.map((item) => (
                <ListItem key={item} disableGutters alignItems="flex-start">
                  <ListItemIcon sx={{ minWidth: 32, mt: 0.5 }}>
                    <CheckIcon fontSize="small" color="success" />
                  </ListItemIcon>
                  <ListItemText primary={item} primaryTypographyProps={{ sx: { fontFamily: 'inherit', textAlign: 'start' } }} />
                </ListItem>
              ))}
            </List>
          </>
        )}

        <SectionTitle>{t.stepsTitle}</SectionTitle>
        <Stack spacing={1.5}>
          {guide.steps.map((step, i) => (
            <Paper key={step.title} variant="outlined" sx={{ p: 2, borderRadius: 2, display: 'flex', gap: 2 }}>
              <Box
                sx={{
                  width: 32,
                  height: 32,
                  borderRadius: '50%',
                  bgcolor: 'primary.main',
                  color: 'primary.contrastText',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  flexShrink: 0,
                  fontFamily: 'Roboto, sans-serif'
                }}
              >
                {i + 1}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography fontWeight={700} sx={{ fontFamily: 'inherit' }}>{step.title}</Typography>
                <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5, paddingInlineEnd: 0 }}>
                  {step.details.map((d) => (
                    <Typography component="li" variant="body2" key={d} sx={{ mb: 0.5, fontFamily: 'inherit' }}>
                      {d}
                    </Typography>
                  ))}
                </Box>
              </Box>
            </Paper>
          ))}
        </Stack>

        {guide.afterSubmit?.length > 0 && (
          <>
            <SectionTitle>{t.afterSubmit}</SectionTitle>
            <Stack spacing={0.5}>
              {guide.afterSubmit.map((s, i) => (
                <Box key={s}>
                  <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
                    <Typography variant="body2" sx={{ fontFamily: 'inherit' }}>{s}</Typography>
                  </Paper>
                  {i < guide.afterSubmit.length - 1 && (
                    <Box sx={{ display: 'flex', justifyContent: 'center', color: 'text.disabled' }}>
                      <ArrowDownIcon fontSize="small" />
                    </Box>
                  )}
                </Box>
              ))}
            </Stack>
          </>
        )}

        {guide.commonErrors?.length > 0 && (
          <>
            <SectionTitle>{t.ifError}</SectionTitle>
            {t.errorNote && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, fontFamily: 'inherit' }}>
                {t.errorNote}
              </Typography>
            )}
            <Stack spacing={1}>
              {guide.commonErrors.map((e) => (
                <Paper key={e.message} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <ErrorIcon fontSize="small" color="error" sx={{ mt: 0.25 }} />
                    <Box sx={{ minWidth: 0 }}>
                      {/* The exact English message the form shows */}
                      <Typography variant="body2" fontWeight={700} dir="ltr" sx={{ fontFamily: 'Roboto, sans-serif', textAlign: rtl ? 'right' : 'left' }}>
                        &ldquo;{e.message}&rdquo;
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'inherit' }}>
                        {e.fix}
                      </Typography>
                    </Box>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          </>
        )}

        {guide.tips?.length > 0 && (
          <>
            <Divider sx={{ mt: 4, mb: 2 }} />
            {guide.tips.map((tip) => (
              <Stack key={tip} direction="row" spacing={1} alignItems="flex-start" sx={{ mb: 1 }}>
                <TipIcon fontSize="small" color="warning" sx={{ mt: 0.25 }} />
                <Typography variant="body2" sx={{ fontFamily: 'inherit' }}>{tip}</Typography>
              </Stack>
            ))}
          </>
        )}
      </Paper>
    </Box>
  );
};

/* ─── Guide list ────────────────────────────────────────────────────────── */
const HelpCenter = () => {
  const { guideId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [query, setQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('All');
  const [lang, setLang] = useState(readLang);

  const rtl = lang === 'ur';
  const t = HELP_UI[lang];

  useEffect(() => {
    if (rtl) ensureUrduFont();
  }, [rtl]);

  const changeLang = (_, value) => {
    if (!value) return;
    setLang(value);
    try {
      localStorage.setItem(LANG_KEY, value);
    } catch {
      /* private window — choice just isn't remembered */
    }
  };

  const canAccess = (path) =>
    !!user && !!path && isRouteAccessible(user.role, path, user.subRoles, user.roleRef, user.roles);

  const filtered = useMemo(
    () =>
      HELP_GUIDES.filter(
        (g) => (moduleFilter === 'All' || g.module === moduleFilter) && matchesQuery(g, query.trim(), lang)
      ).map((g) => localizeGuide(g, lang)),
    [query, moduleFilter, lang]
  );

  const rawGuide = guideId ? findHelpGuide(guideId) : null;
  const guide = localizeGuide(rawGuide, lang);

  return (
    <Box
      dir={rtl ? 'rtl' : 'ltr'}
      lang={lang}
      sx={{
        p: { xs: 2, sm: 3 },
        maxWidth: 1000,
        mx: 'auto',
        fontFamily: rtl ? URDU_FONT : undefined,
        // Nastaliq needs taller lines to stay readable
        ...(rtl && { lineHeight: 2.1, '& .MuiTypography-root': { lineHeight: 2.1 } })
      }}
    >
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
        <ToggleButtonGroup size="small" exclusive value={lang} onChange={changeLang} aria-label="language" dir="ltr">
          <ToggleButton value="en" sx={{ px: 2 }}>
            <TranslateIcon fontSize="small" sx={{ mr: 0.75 }} />
            English
          </ToggleButton>
          <ToggleButton value="ur" sx={{ px: 2, fontFamily: URDU_FONT, fontSize: '1rem' }}>
            اردو
          </ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {guideId ? (
        guide ? (
          <GuideView guide={guide} canOpenForm={canAccess(guide.formPath)} t={t} lang={lang} />
        ) : (
          <Alert
            severity="warning"
            action={<Button onClick={() => navigate('/help')}>{t.allGuides}</Button>}
          >
            {t.notFound}
          </Alert>
        )
      ) : (
        <>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
            <HelpIcon color="primary" sx={{ fontSize: 34 }} />
            <Typography variant="h4" fontWeight={800} sx={{ fontFamily: 'inherit' }}>
              {t.helpCenter}
            </Typography>
          </Stack>
          <Typography color="text.secondary" sx={{ mb: 3, fontFamily: 'inherit' }}>
            {t.intro}
          </Typography>

          <TextField
            fullWidth
            placeholder={t.search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon />
                </InputAdornment>
              ),
              sx: { fontFamily: 'inherit' }
            }}
            sx={{ mb: 2, bgcolor: 'background.paper' }}
          />

          {HELP_MODULES.length > 1 && (
            <Stack direction="row" spacing={1} sx={{ mb: 3, flexWrap: 'wrap', rowGap: 1 }}>
              {['All', ...HELP_MODULES].map((m) => (
                <Chip
                  key={m}
                  label={m === 'All' ? t.all : moduleLabel(m, lang)}
                  color={moduleFilter === m ? 'primary' : 'default'}
                  variant={moduleFilter === m ? 'filled' : 'outlined'}
                  onClick={() => setModuleFilter(m)}
                  sx={{ fontFamily: 'inherit' }}
                />
              ))}
            </Stack>
          )}

          {filtered.length === 0 ? (
            <Alert severity="info" sx={{ fontFamily: 'inherit' }}>{t.noMatch(query)}</Alert>
          ) : (
            <Grid container spacing={2}>
              {filtered.map((g) => (
                <Grid item xs={12} sm={6} key={g.id}>
                  <Card variant="outlined" sx={{ height: '100%', borderRadius: 3 }}>
                    <CardActionArea
                      onClick={() => navigate(`/help/${g.id}`)}
                      sx={{ height: '100%', alignItems: 'flex-start', display: 'flex', textAlign: 'start' }}
                    >
                      <CardContent sx={{ width: '100%' }}>
                        <Chip label={moduleLabel(g.module, lang)} size="small" variant="outlined" sx={{ mb: 1, fontFamily: 'inherit' }} />
                        <Typography variant="h6" fontWeight={700} sx={{ fontFamily: 'inherit' }}>
                          {g.title}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5, fontFamily: 'inherit' }}>
                          {g.summary}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'inherit' }}>
                          <span dir="ltr">{g.menuPath.join(' → ')}</span> · {g.steps.length} {t.steps}
                        </Typography>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                </Grid>
              ))}
            </Grid>
          )}
        </>
      )}
    </Box>
  );
};

export default HelpCenter;
